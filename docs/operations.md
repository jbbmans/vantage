# Operations

This is the Vantage team's run book for the central service. Commands do not run Vantage; what a Unit Instance's
Unit Managers do for themselves is in the Unit Manager console, and is noted where it touches these steps.

The runtime Docker image holds Node and the application, without npm, npx, Yarn or Corepack, so the commands here call each script with `node scripts/...`. They work the same in a source checkout. The image's base is pinned by digest, and Debian's security updates are applied when the image is built, so two builds on different days can differ in their OS packages. CI scans the built image and fails on fixable high and critical findings. Identify the image you deploy by its digest, as your registry or host records it (for a local build, `docker image inspect --format '{{.Id}}' <image>`).

Repository code scanning uses GitHub default setup for alert uploads. The checked-in extended CodeQL workflow retains SARIF results as an artifact and does not upload by default, avoiding GitHub's rejection of advanced uploads while default setup is enabled. Review the artifact and the Security tab. To switch to advanced uploads, disable default setup in repository settings and set `VANTAGE_CODEQL_UPLOAD=true`; do not interpret a completed analysis job as a finding-free result.

## Backups

A backup is the whole service as it is stored: every Unit Instance, account, password hash, sealed secret, record
and the audit trail. It is not the same thing as a data export (see [Backups are not exports](#backups-are-not-exports)).
Take a consistent copy of the SQLite file (SQLite's online backup API, safe while the app runs) weekly and before
every upgrade, and store it somewhere the data classification allows. Render disks are not backed up for you.

- **On the server** (the way to do it on an accredited host): `VANTAGE_DB=/data/vantage.db node scripts/backup.ts /backups/vantage-$(date +%F).db`. The copy is one self-contained file, readable by its owner only from its first page (a copy that fails is removed), and a directory the script makes for it is the service account's alone; the script prints the newest audit entry it holds. Encrypt it before it leaves the host.
- **From the browser**, only where `VANTAGE_BROWSER_BACKUPS=true` is set (it is off by default): **Vantage Administrator console → Backup and restore → Download backup** (Lead Vantage Administrators). Every other Lead Vantage Administrator is notified each time a backup or service archive is downloaded. Set `VANTAGE_BROWSER_BACKUPS=false` to close this path where policy requires backups to stay on the server.

Every copy is checked before it counts (ADR-0041): SQLite's full integrity check, one self-contained file with no
write-ahead log beside it, a Vantage schema this build knows, and the audit trail verifying when the script has
`VANTAGE_SECRET` (the browser download always checks it). A copy whose file fails is removed and the script exits 1,
saying whether the live database passes the same check: if it does, the copy was damaged on its way to the backup
disk; if it does not, the database itself is damaged and the last good backup is the way back. A live database at a
newer schema than this build's is said to be one, for the build that runs it to back up. A trail that does not verify,
including audit entries with no chain key or head to check them against and a trail that cannot be read through,
does not remove a fresh copy: the copy holds exactly what the live database holds, so it is kept, the script warns,
and the record says the trail is broken. In the Vantage Administrator console look at **Overview → Audit chain** before
relying on it, since a restore refuses such a trail. A sound copy gets its
SHA-256 beside it as `<copy>.sha256`, in the form `sha256sum -c` reads, and the record keeps it; a download carries it
as its `Content-Digest` header. Check any backup later, before moving it or before relying on it:

```
VANTAGE_DB=/data/vantage.db VANTAGE_SECRET=... node scripts/backup.ts --verify /backups/vantage-2026-10-14.db
```

It runs the same check, writes nothing, says whether this database recorded taking that copy (by its SHA-256), and
exits 0 when the backup is sound and 1 when it is not: damaged, truncated, not a database, missing part of itself, or
no longer the bytes its `.sha256` names. Keep the `.sha256` with the copy when it moves.

Each backup taken either way is recorded in the database it copied: when, how, its size, file name and newest audit
entry, its SHA-256 and that it passed its check, and for a download, who took it. A download is audited as it happens; a backup taken with `node scripts/backup.ts` is
audited by the running service within five minutes, or at its next start, because the script does not hold the key
the audit trail is sealed with. **Database → Backups and drills** shows the last ten and whether the newest is fresh. One older
than `VANTAGE_BACKUP_MAX_AGE_HOURS` (default 168, a week) or none at all needs attention on the console's health check.
**Unit Instance operations** says, for each Unit Instance, whether the newest backup holds it at all (one created after
it is in no backup yet) and how many of its audited actions came after it. If the script cannot record the backup, the
copy still stands and the script says so. A snapshot the hosting environment takes on its own (a volume snapshot,
storage replication) never passes through Vantage and is not shown (I-28).

## Restore drills

A backup nobody has restored is a backup nobody knows restores. Rehearse one with the service running (ADR-0041):

```
VANTAGE_DB=/data/vantage.db VANTAGE_SECRET=... node scripts/restore.ts DRILL --from /backups/vantage-2026-10-14.db
```

The drill takes no lock and replaces nothing. It checks the backup as `--verify` does, with the trail required, copies
it into a private scratch file beside the live database, applies every step a restore applies (secrets sealed again
under the current secret, sign-ins and queued mail dropped, support and limit approvals cancelled, the restore recorded), opens
the result with this build as the next start would (an older backup is upgraded, with its rows counted), checks it
again under `VANTAGE_SECRET` alone, reads the live database to say what a restore would undo in each Unit Instance, and
removes the scratch copy. It exits 0 when the backup restores. The live database records the drill and the running
service writes it into the platform audit trail (`restore_drill`) within five minutes; a drill that fails, a drill
of a backup that is not there among them, tells the Vantage staff who hold the backups. A drill that stops on an error
before it finishes is recorded as stopped, and staff are told to drill again once that is put right, since it says
nothing yet about the backup. A drill stopped for too little room is recorded as refused and tells no one.
**Backup and restore → Restore drills** lists them, and **Database → Backups and drills** shows the last one; a stopped drill
shows as stopped, not failed. The live database keeps every drill until the service has audited it (up to 200), then
the last twenty. Who ran each, as which account on the host, and the name a refused dry run gave are shown only to
staff who hold the backups or read the audit trail; other staff see a path on the host in a drill's message by its file
name alone.
Drill the newest backup after each upgrade and at least monthly, and before any restore. The scratch copy needs as much
free space beside the database as the backup's size; a restore and its dry run need the live database's size as well. Ctrl-C stops a drill at once; one stopped so can leave its
scratch copy (`.vantage-drill-<stamp>-<pid>.db`) beside the database, to delete.

## Restoring from a backup

Restoring is done on the host, with the service stopped, by a Lead Vantage Administrator's authority, and it is
audited (ADR-0014). `node scripts/restore.ts` is the only supported way. Where the only shell on the database's disk is
the running service's own, as on Render, restore into a new file beside it instead: see
[Restoring a backup](deploy-render.md#restoring-a-backup) in the Render guide.

1. **Drill the backup** with the service running, as above. With `--dry-run`, the restore command runs the same drill
   and also checks who authorized it, still with the service running:
   ```
   VANTAGE_DB=/data/vantage.db VANTAGE_RESTORE=1 node scripts/restore.ts REPLACE-DATABASE \
     --from /backups/vantage-2026-10-14.db --by bolger --reason "Ransomware on the host; back to last night" \
     --change INC-4471 --dry-run
   ```
   It refuses a backup that fails its check or no longer matches its `.sha256`, one that does not verify under this
   service's `VANTAGE_SECRET`, and a `--by` that is not an active Lead Vantage Administrator. When the database here,
   or its accounts, cannot be read, `--by` is checked against the backup instead and the command says so; a backup or
   database from before platform roles names its Lead Vantage Administrators as that build did. It prints how many
   audit entries after the backup a restore would undo, in how many Unit Instances, and how many of them changed
   accounts, authority or holds; a damaged database it cannot read that from still restores. A dry run stopped for
   who authorized it, for another database's backup or for too little room is recorded and audited as refused, and
   tells no one the backup failed, since it never rehearsed it.
   A restore needs free space beside the database for the backup's size and the live database's size together, since
   it keeps a copy of what it replaces. The dry run asks for the same, so a shortage shows before the service is stopped.
2. **Vantage Administrator console → Maintenance → Start maintenance**, with the reason (the change or incident
   record's number, I-35). Then stop the service.
3. **Run it** without `--dry-run`. It refuses while anything holds the database open. It keeps the database it
   replaces as `vantage-before-restore-<stamp>.db` beside it, with its `.sha256` (Ctrl-C while that copy is drawn
   removes it and replaces nothing), signs everyone out, drops the backup's sign-in links
   and queued mail (each message that was waiting reads as failed in the mail log, so it can be sent again), cancels
   support and limit approvals waiting, and records the restore in the database it puts in place.
   A backup of another Vantage database is refused unless `--different-database` says so. A backup that names no
   database is this one's only when this database's trail holds its newest entry with the same hash. Maintenance that
   is on here stays on in the restored database, with its reason, message and expected end; every other setting is the
   backup's. A window that was scheduled ahead no longer opens the service at its planned end. When the database here
   cannot be read there is nothing to carry over, so the service opens at its start unless the backup was taken during
   maintenance: keep people away from it until step 4 is done.
4. **Start the service, check it, then end maintenance.** At its start the service writes `database_restored` into the platform
   trail and every Unit Instance's, and tells Vantage staff, every Unit Instance's Lead Unit Managers and the
   administrator who authorized it. **Backup and restore → Restores** lists each restore, with the account, authority
   and hold changes it undid, for the people who made them to make again.
5. **Keep or remove the safety copy** by the host's retention (I-36). It holds everything the restore undid.

**Never copy a `.db` file over the live one by hand.** The service notes the newest audit entry its database holds
beside it (`<database>.lineage`, or `VANTAGE_LINEAGE_FILE`; `off` turns it off). A start that finds its database no
longer holds that entry, with no `node scripts/restore.ts` run to explain it, records that the database was replaced outside the
restore command (`database_replaced`), shows it on every Unit Instance's health for 14 days, and tells Vantage staff
and the Lead Unit Managers. The lineage lives on the same host: it catches a mistake or an old procedure, not someone
who rewrites it too. That is what the off-host audit copy is for (below).

## Backups are not exports

**Backup and restore → Not backups: data exports** lists every other file Vantage writes out or takes in
(`shared/dataTransfer.ts`): a Unit Instance's structure, roster, configuration and audit trail, the platform audit
trail, a unit's shared work, a person's own export, reports, and the account roster, personnel feed, activity,
spreadsheet and saved-email imports. Each is one Unit Instance's, unit's or person's data for its own use. None of
them restores anything, and none of their imports takes a backup: each refuses a database file or the service
archive with a message saying what it is. The service archive import refuses a data export the same way.

Every one of these downloads, and the service archive, is drawn in one export line (ADR-0057). A file past 8 MB is
drawn into a directory of its own in the service's temporary directory (what Node's `os.tmpdir()` returns: `TMPDIR`,
else `TMP`, else `TEMP`, else `/tmp`), named `vantage-export-*`, that only the service account opens, and removed once
it is sent, refused or dropped. A file a stopped process left (a crash, or a stop that did not wait for a download) is
removed when the server starts, and the hourly **Export file sweep** job removes any still there. Such a file holds the
records it exports until then, so keep the temporary directory on storage held to the same rules as the database.

## Upgrades

A start that migrates the database counts every table's rows, and each Unit Instance's, before and after
(ADR-0014). An upgrade that leaves fewer rows anywhere, which no migration declared, is recorded as having changed
rows: the start logs it, writes `upgrade_rows_lost` into the platform trail and each affected Unit Instance's, and
tells Vantage staff and that Unit Instance's Lead Unit Managers. A migration that fails is rolled back, recorded and
audited as `upgrade_failed`, and the start stops. **Database → Schema upgrades** lists the last ten;
a Vantage Administrator marks a changed or failed one reviewed with what they found (`upgrade_reviewed`). Until then,
each affected Unit Instance shows it as needing attention.

Before a start migrates anything, it keeps a copy of the database as the last build left it (ADR-0041). It runs
SQLite's quick check on the database, copies it into `vantage-before-upgrade-<from>-to-<to>-<stamp>-<tag>.db`,
owner-only from before its first byte, with its `.sha256`, and checks the copy (sound, at the old schema, holding every
audit entry). `<tag>` is eight hexadecimal characters taken from the database's path, so the copies of two databases
in one directory are told apart. Only then does it migrate. A database that fails the check, or a copy that cannot be
made or does not check out, stops the start with nothing migrated and says why; the database stays at its old schema
for the previous build. There is no setting that skips the copy. A start after a failed upgrade keeps the copy the
failed start took, and takes none of its own, while that copy is still there and matches its `.sha256` and nothing was
written to the database since: every row of every table, its settings included, is as the failed start left it.
Once anything was, a row added, removed or only changed, after the previous build served it again, a correction by
hand or a restore, the start takes a copy of the database as it now is. The
copies failed starts named since the last upgrade that completed are never pruned: restarting never removes the
database as it was. A database file that holds rows in any table other than its settings but records no
schema version is refused with nothing copied or migrated, naming the tables; restore the last good backup. The upgrade record, its
`upgrade_verified`, `upgrade_rows_lost` or `upgrade_failed` entry and a failed migration's message name the copy:
restoring it with the previous build is how a lossy or failed upgrade is undone. A database whose audit trail already
does not verify is still upgraded, but its copy carries the same broken trail and a restore refuses it: the start
warns before it migrates, the record and entry say so, and the way back is then the last backup whose trail verifies.
Drill the copy with the previous build first
(`restore.ts DRILL` from this release on; with an older build, `REPLACE-DATABASE --dry-run` with the service
stopped), since this build's drill would upgrade it again, and an upgrade that failed or lost rows on the database
fails or loses them again on its copy. A previous build with no `scripts/restore.ts` (v5.0.0) has no drill: check the
copy with this build's `node scripts/backup.ts --verify <copy>`, which reads it as it is (integrity, schema, audit
trail and its `.sha256`) without upgrading it, then put it back with this build's `restore.ts` with the service stopped
(a restore does not upgrade what it puts in place) and start the previous build.

- `VANTAGE_UPGRADE_COPY_DIR`: where the copies go. Default: the database's own directory. Give it room for one more
  database. A start with too little first removes this database's older copies there, only as many as the new copy
  needs: first any that a stopped start left half written (it has no `.sha256`), then the oldest, never the newest
  finished one and never one a failed start named. When that would not be enough it removes none, stops and says how
  much it needs.
- `VANTAGE_UPGRADE_COPIES_KEPT`: how many of each database's copies stay there, newest first (default 3, 1 to 20).
  The copy just made always stays. Older ones the service made of the same database are removed once it has passed its
  check, or before it when the disk is too short for it (above). One a stopped start left half written is not counted,
  and goes with them. Nothing else in the directory is touched.

These copies are for undoing an upgrade on this host. They do not replace the weekly backup off the host.

### Scheduled backups

The service takes its own backups. In production outside MCEN it does so with nothing set, into a `backups` folder
beside the database (on Render, the service's disk), keeping three; set `VANTAGE_BACKUP_DIR` to choose the directory,
or to `off` to stop them. It takes one when the newest copy there is a day old, looking each hour and from 15 minutes
after each start. Each is taken by `scripts/backup.ts`, so it
is checked, gets its `.sha256` and is recorded and audited as a backup taken by hand. A copy that fails its check is
removed and the run shows as failed under Scheduled jobs in the console. One cut off partway, by a stop of the service
or by its 30-minute limit, is not counted as a copy: the next look takes another and removes what was left.

- `VANTAGE_BACKUP_DIR`: where the copies go, named `vantage-scheduled-<UTC time>.db`, or `off`. Unset, a `backups`
  folder beside the database in production outside MCEN, and nothing scheduled elsewhere. On Render, name a folder on
  the service's disk, such as `/data/backups`: the service may write nowhere else. The disk then holds the
  database and its copies, so leave room for one more copy than are kept: a copy is not taken when it would leave less
  than a tenth of the disk (64 MB at least) free, or less than the copy before an upgrade needs when that goes to the
  same disk, and the run fails and says how much it needs.
- `VANTAGE_BACKUP_EVERY_HOURS`: how old the newest copy may get (default 24, 1 to 168).
- `VANTAGE_BACKUPS_KEPT`: how many scheduled copies stay, newest first (default 7 in a directory you set, 3 in the
  default folder; 1 to 60). Older ones are removed
  only after a new one passes its check, or before it when there is no room for the new one, so lowering this number
  makes room at the next run. Other files in the directory are never touched. The `.sha256` beside a copy is
  written last and is how the service knows the copy is whole, so keep the two together: a scheduled copy left there
  without its `.sha256` is taken for one that was cut off, and is removed.

A copy on the same disk guards against a bad change or a damaged file, not against losing the disk. Move copies off
the host as the data's classification allows.

## Each Unit Instance's operations

**Vantage Administrator console → Instance operations** lists every Unit Instance with the version and schema it runs,
its last upgrade and whether it kept its rows, its health, its backup freshness, its last restore and any feature
withheld from it. A Unit Instance's own role holders see theirs under **Operations** in the Unit Manager console,
with the service's own checks as one status.

On the host, `VANTAGE_DB=/data/vantage.db node scripts/operations-report.ts > operations.json` prints the same as JSON
(`vantage-operations/1`) without starting Vantage or writing anything, for whatever watches many deployments at once
(I-34). It reports the service's own health as not checked, since that needs the running process.

## Withholding a feature from one Unit Instance

**Feature flags → Withheld from one Unit Instance** turns file attachments or spreadsheet intake off for one Unit
Instance, with a reason its Lead Unit Managers are told; **Give it back** returns it to the service's setting. Both
are audited in the platform trail and the Unit Instance's. Withholding never turns on what the service has off, and
AI stays service-wide. Files already attached stay readable.

## Moving the service to another host

The service moves as one JSON file, the service archive: organizations and their roles, platform staff, accounts
(password hashes, TOTP secrets, passkeys), units, roles, memberships, every record, attachments, notifications, Vantage
access history and the audit trail. Take the steps in this order. A service with an address for each part answers only
under the names it is given, so the new host is set up under an address of its own before DNS points to it.

Before you start: the import takes a file of at most 512 MB. **Backup and restore → Service archive** and the import's
refusal say so, and attachments take about a third more room in the file than in the database. A larger service moves
as a backup instead (below).

1. **On the old host, Vantage Administrator console → Maintenance → Start maintenance**, by hand and not scheduled
   ahead, so nobody saves work there that the file would miss.
2. **Set `VANTAGE_BROWSER_BACKUPS=true` on the old host and restart it.** The archive is downloaded through the browser,
   which is off unless this is set. Maintenance stays on through the restart.
3. **Backup and restore → Export the service.** Check the size of the file you saved against the 512 MB. It holds every
   password hash and sealed secret, so keep it where the data classification allows and delete it once the move is done.
4. **Remove `VANTAGE_BROWSER_BACKUPS` from the old host and restart it.** Leave the old service running, in maintenance.
5. **Start Vantage on the new host with only its own temporary address**, an HTTPS one (Docker image, or
   `npm ci && npm run build && npm start`): `VANTAGE_PUBLIC_URL` set to it, or `VANTAGE_APP_URL` under `mcen`, and
   the other address settings and `VANTAGE_RP_ID` left unset. Set:
   - the same `VANTAGE_SECRET` (or the new secret with the old one as `VANTAGE_SECRET_PREVIOUS`, see
     [Changing the secret](#changing-the-secret)), otherwise TOTP secrets cannot be decrypted and the audit chain will
     not verify;
   - `VANTAGE_SELF_REGISTRATION` as it was on the old host. Outside MCEN, a host that does not set it lets anyone who
     reaches it create an account until the import brings the old service's saved settings;
   - the old host's other settings, without `VANTAGE_BROWSER_BACKUPS`.
6. **Complete setup** at the temporary address with any throwaway account, then **Backup and restore → Choose export to
   import** and **Import and replace**. The import replaces everything, including that throwaway account, and resets
   every session. The maintenance from step 1 comes with the file, so the new service stays closed. Add no passkey while
   the temporary address is in use: a passkey belongs to the address it was made at. Those that came with the file work
   again after the next step, if the final address is the one they were made at; until then, sign in with an
   authenticator app.
7. **Set the final addresses on the new host and restart it:** `VANTAGE_PUBLIC_URL`, or `VANTAGE_SITE_URL`,
   `VANTAGE_APP_URL`, `VANTAGE_CONSOLE_URL`, `VANTAGE_ADMIN_URL` and `VANTAGE_RP_ID`, as the old host had them.
8. **Point DNS at the new host.**
9. **Check it at the final address:** sign in, open a record and an attachment, and look at **Audit chain** on
   the console's Overview and at **Operations**. If it is not right, point DNS back and end maintenance on
   the old service, which still holds everything up to step 1.
10. **End maintenance** on the new host, then stop the old one.

**A service whose archive is over 512 MB** moves as a backup. In place of steps 2 to 4, take one on the old host with
`node scripts/backup.ts` once maintenance is on, and carry it and its `.sha256` across. In place of step 5, only set
those settings: the first start waits for the backup. In place of step 6, with no file yet at the new host's
`VANTAGE_DB`, put the backup there with `node scripts/restore.ts REPLACE-DATABASE`
([Restoring from a backup](#restoring-from-a-backup), step 3), then start Vantage. There is no setup to complete, and
maintenance comes with it. Drill the backup on the old host first, and rehearse the move with a throwaway host.

## Changing the secret

`VANTAGE_SECRET` seals the values Vantage keeps encrypted (authenticator secrets, mailbox tokens, the DKIM key,
queued mail) and the chain key the audit log and case histories are signed with. To change it, for a schedule or
because it may have been exposed:

1. Set the new value as `VANTAGE_SECRET` and the old one as `VANTAGE_SECRET_PREVIOUS`.
2. Start Vantage once. That start re-seals every stored value and the chain key under the new secret, and logs how
   many values it changed. The audit chain and case histories keep verifying: they are signed with the chain key,
   which does not change.
3. Remove `VANTAGE_SECRET_PREVIOUS` and restart.

A production start refuses the placeholder in `.env.example` and the development secret as `VANTAGE_SECRET`, since both
are published. A service that already ran with one of them changes it by the same steps: the published value goes in
`VANTAGE_SECRET_PREVIOUS`, which still takes it.

Started with a secret that opens nothing in the database, Vantage refuses to start and says which variable to set.
Exports taken before the change still import while `VANTAGE_SECRET_PREVIOUS` holds the old value.

If a stored value was sealed under a secret older than either of the two, the start cannot open it. It says so: a
warning on the console and a `sealed_values_unopened` audit record name where the values are kept and how many,
never a value. They are left as they are and stop working (an authenticator no longer verifies, a mailbox connection
no longer reads, a queued message is not sent). Name every earlier secret in `VANTAGE_SECRET_PREVIOUS`, separated by
commas, and start again, or have the owners set those up again. The restore command prints the same warning.

If you believe the chain key itself was exposed, the copies of the audit log held off the host (see
[Audit records off the host](#audit-records-off-the-host)) are the evidence a rewrite would have to match.

## Audit records off the host

The audit chain and case seals detect a change made by somebody who has the database but not the secret. Somebody
who has the whole server has both. What catches them is a copy they do not control. Send one:

- `VANTAGE_AUDIT_SYSLOG=tls://siem.example.mil:6514` (or `tcp://`, `udp://`) sends every audit record, as it is
  committed, to a syslog collector in RFC 5424 format (facility 13, log audit; octet-counted framing on TCP and TLS).
  `VANTAGE_AUDIT_SYSLOG_CA` names a CA bundle for a `tls://` collector whose certificate is not in the system store.
  Where that file cannot be read, the start is refused and names the setting. A collector that is down never stops a
  start.
  To a `tcp://` or `tls://` collector no waiting record is dropped: the audit table is the queue. A cursor marks the last record
  the connection kept, so an outage of any length is caught up in order when the collector returns, and a restart
  resumes where the last process stopped. Syslog has no acknowledgement, so a record counts as sent only once its
  write was flushed and the connection then stayed up for a second; anything short of that is sent again. When a
  connection ends in an error, what was counted in the last 20 minutes is sent again too, because a network path can go
  dead without a word and Linux takes about 16 minutes to notice. So a record can arrive more than once, and the
  collector tells a repeat by its `id`. Records can still be missing at the collector, though never from the audit
  table, if Vantage is stopped or restarted while the path is silently dead, if the path goes dead that way twice in a
  row, if the host is set to wait longer than that, if a collector goes away after it had stopped reading for longer
  than that, or if something between the two takes records, does not pass them on and then closes the connection in
  the ordinary way. After a network fault, compare the collector's copy with the
  audit trail. The console's **waiting** figure is what the
  collector has not yet confirmed, and Operations needs attention once the oldest of it has waited more than five
  minutes: the collector is away, has stopped reading, or is still catching up after an outage. Nothing is lost by the
  wait. `udp://` is best effort and keeps no cursor.
- `VANTAGE_AUDIT_STDOUT=true` writes each record to standard output as one JSON line, for a platform that already
  ships container logs somewhere you keep.

Each record carries its `entry_hash`, so a collector's copy can be compared with the chain at any time. The daily
anchor of every case history's head is an audit record and travels the same way. So does the daily anchor of the
audit chain's own head (`audit_chain_anchored`, naming its seq, hash and entry count), written each day something
was written. To check a kept anchor, open **Audit trail** in the Vantage Administrator console and use **Check a
kept anchor** in the Audit chain anchors panel with its seq and hash: the result is audited, and a failed check
tells every Lead Vantage Administrator (ADR-0013). Who keeps the copy and how often it is compared is
INFRASTRUCTURE_QUESTIONS I-30. The Vantage Administrator console's Audit chain panel says where copies go, how many
were sent, and warns when there are none.

## Adding people from a roster

A Unit Instance's Unit Managers do this themselves: **Unit Manager console → People → Import accounts** takes an `.xlsx` or `.csv` with a header row. `Username`, `First Name` and `Last Name` are required; `Rank`, `L2 Command` (or `Command`), `Fire Team` (or `Team`, `Unit`, `Section`), `Email`, `Temporary Password`, `Role` and `Billet` are used when present. The file is read and every row is shown first: what will be created, what already exists, and what is skipped and why. Nothing is written until you confirm.

- Each command and team is matched to a unit of that organization by name or short name, or created inside it: a command directly under the organization's top unit (or the top unit itself, if the roster names it), a team under its command. New units are governed from above, by the top unit's leader and the Unit Instance's Unit Managers. A row that names no unit joins the top unit. Units of other organizations are never matched.
- Roles are the unit's role names (`Marine`, `NCO`, `Fire Team Leader`, `SNCO`, `SNCOIC`). Unit Leader goes with ownership and cannot be imported.
- Every account starts on its temporary password and must choose its own at first sign-in. A row with no temporary password gets one, shown once after the import with a download.
- A username that already exists is left as it is (it may belong to someone in another organization), so the same roster can be imported again safely. Invite that person with a join code instead.

The roster holds names, email addresses and passwords. Keep it out of the repository and delete it once everyone has signed in.

## Starting over

`scripts/start-over.ts` erases every account, unit and record, creates the Lead Vantage Administrator account and its first unit, and optionally imports a roster, in one run. It first saves a copy of the database beside it (`/data/vantage-before-start-over-<time>.db`). It empties the tables in place, so the running server carries on without a restart, and everyone who was signed in is signed out. Run it from the build the server is running: a newer one is refused with nothing changed, because it would upgrade the database under that server. Deploy the new build first, or stop the server.

On Render, open the `vantage` service → **Shell**:

```sh
cd /app
cat > /tmp/roster.csv <<'ROSTER'
Rank,First Name,Last Name,L2 Command,Fire Team,Username,Email,Temporary Password,Role,Billet
...one line per person...
ROSTER
VANTAGE_START_OVER=1 VANTAGE_ADMIN_PASSWORD='<owner password>' node scripts/start-over.ts ERASE-EVERYTHING \
  --unit "Example Command" --short EXCMD --roster /tmp/roster.csv
rm /tmp/roster.csv
```

The new account is `vantage.admin` (`--admin` to change it), named Vantage Admin (`--first`, `--last`): a Lead Vantage Administrator, and Lead Unit Manager and leader of the first Unit Instance. Name the unit what the roster calls its command, so the import files people under it. Nothing is erased if the password is too weak, the arguments are wrong, or the roster cannot be read. Once the new setup is confirmed, delete the backup: `rm /data/vantage-before-start-over-*.db`.

To start again from first-run setup instead, in the same **Shell**: run `VANTAGE_FACTORY_RESET=1 node scripts/factory-reset.ts ERASE-EVERYTHING`, then **Manual Deploy → Restart service**. First-run setup on the site asks for the **Deployment setup token** (Render → Environment → `VANTAGE_SETUP_TOKEN`); then **Import accounts** as above. This one deletes the database file and keeps no copy, so take a backup first if anything in it may be wanted. Both ways need a shell: `VANTAGE_FACTORY_RESET` set in Environment does nothing by itself.

## Recovering access

- **A Unit Instance with no Lead Unit Manager left** (moved, separated, locked out): **Vantage Administrator console → Unit Instances → Name Lead Unit Manager** names one, only for a Unit Instance with none, and never the Vantage Administrator doing it (ADR-0010). Someone not yet a member is seated in its top unit. A Unit Instance that has Lead Unit Managers names its own. A Lead Unit Manager who has left every unit of the instance, or been separated by the roster feed, no longer counts.
- **Every Lead Vantage Administrator locked out:** `VANTAGE_RECOVERY=1 node scripts/recover-operator.ts <username>` on the server makes that account a Lead Vantage Administrator again, active and with any lock lifted, by the way this instance signs people in. Where passwords are accepted it removes the authenticator, recovery codes and passkeys and prints a temporary password. Where a CAC is the only way in it sets no password: the account signs in with its card, and `--edipi <ten digits>` links one if none is linked. Where the organization's provider is the only way in it sets no password either: the account signs in there, and `--email <address>` or `--edipi <ten digits>` gives the provider something to find it by. On Render use `render ssh vantage` then `cd /app && VANTAGE_RECOVERY=1 node scripts/recover-operator.ts <username>`. Sessions for that user are reset, and a password reset link sent before the recovery stops working; with a temporary password, sign in and set a new one. In a shell that does not carry the service's settings, give them on the command as well, `VANTAGE_DB=/data/vantage.db` among them: where there is no database at that path the script says so and makes none. It runs beside the server and leaves the imports and messages under way alone. A build newer than the running server is refused with nothing changed: deploy it first, or stop the server.

- **Vantage staff and second factors:** anyone holding a staff role signs in with TOTP, a passkey, a CAC or the identity provider; a password alone is refused (`second_factor_required`), and staff cannot remove their last factor. The start-up log names any staff account that has none. After `recover-operator.ts`, or support's **Reset 2FA** then **Temp password**, the temporary password signs in once so the person can change it and add a factor. `VANTAGE_STAFF_SECOND_FACTOR=false` turns the rule off; use it only to recover, then remove it.

## Lost phone

Anyone can clear their own after signing in with a recovery code. Otherwise it is Vantage support's: **Vantage Administrator console → Accounts → Reset 2FA** removes the authenticator, recovery codes and passkeys, signs the person out everywhere, and tells them. Then **Temp password** if the password is lost too. An account can belong to more than one organization, so a Unit Instance's Unit Managers can unlock and sign out their members but not reset their credentials. Each step Vantage support takes on an account is written into the audit trail of every Unit Instance the person serves in, and where they hold a Unit Instance role or lead a unit, its Lead Unit Managers are told. A Vantage staff member's own account is recovered only by a Lead Vantage Administrator.

## Maintenance mode

**Vantage Administrator console → Maintenance → Start maintenance** (Lead Vantage Administrators and Vantage Administrators, `platform.maintenance`) blocks everyone but Vantage staff with a 503, in every Unit Instance, including registration, invitations and password resets. Others can still sign in, but every other request is refused until it ends. Turn it on before a restore or a move.

- **Starting** needs a reason of at least ten characters, kept with staff and in the audit trail. It may carry a message for everyone else and an expected end within a week. Every refused request and the sign-in page show that message and the expected end, in the deployment's time zone.
- **It ends only when somebody ends it** (**End maintenance**, with an optional note). An expected end that passes needs attention on the health check; it does not open the service on its own. Maintenance scheduled ahead is the exception (below).
- **The other Vantage staff are told** each time it starts and ends, and the audit trail records `maintenance_on` with the reason and expected end, and `maintenance_off` with how long it lasted and the note. A banner on every console page says it is on.
- Maintenance is no longer a setting: `PUT /api/platform/runtime` refuses `maintenance`, and Settings and Backup and restore link here.

### Maintenance scheduled ahead

**Maintenance → Scheduled ahead** (`platform.maintenance`) plans a window (ADR-0053): a reason for the staff and the
trail, what everyone is told, a start at least a minute and at most 30 days ahead, and a planned end within a week of
it. Two windows never overlap.

- Everyone sees the message and the times on every page and on the sign-in page from the moment it is scheduled. The
  reason stays with the staff.
- **At the start** the service closes on its own, in the trail as `maintenance_on` by the service, naming who scheduled
  it. Already in maintenance, it stays as it was closed. If the service was down at the start, it closes late while the
  planned end is still ahead; after that the window is marked missed and the staff are told.
- **At the planned end** it opens again on its own (`maintenance_off` by the service) and the staff are told. To keep it
  closed longer, use **Move the planned end** before then (within a week of the start). **End maintenance** still ends it
  sooner.
- Before it starts, **Change** moves it and **Cancel** removes it (with a note). Each step is audited and kept in its
  history.

### Database tasks

**Database → Database tasks** runs a fixed list of tasks, never a statement typed in (it was under Maintenance before ADR-0054). Each run is audited as `maintenance_task` with its result, which is counts and table names only.

| Task | What it runs | When |
|---|---|---|
| Check the database for damage | `PRAGMA quick_check` | any time |
| Check references between records | `PRAGMA foreign_key_check` | any time |
| Fold the write-ahead log into the database | `PRAGMA wal_checkpoint(TRUNCATE)` | any time |
| Refresh query statistics | `PRAGMA optimize` | any time |
| Clear expired sessions | the session prune that runs every 15 minutes, now | any time |
| Verify the audit trail and case histories | the audit chain and every case history | any time |
| Compact the database | `VACUUM` | only during maintenance, and only with free disk of about twice the database (its working copy goes to disk, not memory) |

Compacting holds the database for its whole run. Take a backup first. The free disk it needs is reckoned on the pages
in use, which is what it writes.

### Scheduled upkeep

The service keeps the database up on its own (ADR-0042). An hourly job runs the upkeep once the last run is
`VANTAGE_DB_UPKEEP_HOURS` old (default 24, 1 to 168), so a service restarted every day still runs it. It never runs
during maintenance or for a database held in memory. It:

- checks the database for damage with SQLite's full `integrity_check`, which reads every page and index, on a thread
  and a connection of its own, then folds in what was written meanwhile with a passive checkpoint, which takes no lock;
- back on the service's own connection, refreshes the query statistics of every table whose statistics have gone stale
  (`PRAGMA optimize`, under SQLite's analysis limit) and empties the write-ahead log. These two take the write lock, so
  they run where they cannot meet the service's own transactions, and neither waits: another process holding the lock,
  or a reader in the log, leaves the step for the next run. They took 45 ms for 40 stale tables in a 126 MB database
  in the container.

People keep working while it runs. Each run is audited as `database_upkeep`, with no actor, and shows under **Upkeep**
on the **Database** page with its recent runs, on the **Jobs** page, and as the **Database upkeep** health check.
**Run upkeep now** (`platform.maintenance`) runs it whether due or not, never during maintenance or beside a run going. Damage it finds tells the Vantage staff who view the platform and fails the health check until a later run finds
none: restore from the last good backup and raise it with the hosting team. Damage that stops the check (a schema
SQLite cannot read, a header that is not a database) counts as damage too. A run that stops is recorded the same way,
and the next waits its interval; when the last run found damage, the health check keeps failing until one finds none.
On a damaged database the statistics and the log are left as they are. The tasks above still run on demand.

Starting maintenance stops a run under way, and nothing of it is recorded; the first tick after maintenance ends runs
it. A run still going after an hour is recorded as stopped, with the step it was in. SQLite cannot be stopped inside a
step, so the thread ends when that step does: until then no other run starts, and Compact and **Fold the write-ahead
log** say to try again in a minute. A service stopped during a run likewise exits when the step ends. In the container
the full check took about 1.5 seconds for a 288 MB database whose pages were in memory; one read from disk takes
longer.

Deleted text is overwritten where it lay (`secure_delete`), so a record removed from the recycle bin is not left
readable on a free page of the database or of a copy taken from it. What was deleted before this release stays on free
pages until the database is compacted.

## Scheduled jobs

**Jobs** lists each scheduled job of this server process (ADR-0054): its interval, when it last ran and how long it
took, what it did, and whether it is late or failing. **History** opens its saved runs, newest first, from every process
on the database: when, on its schedule or by hand (and by whom, for staff who read the trail), how long, and the result
or why it failed. Each job keeps its newest 50 runs, and its failures and runs by hand from the last 30 days.

A job that runs every six hours or less often (the purge, both anchors, the event and source prunes, and the expiries of
drafts, notices and team messages) goes by its last saved run: the service looks a minute after a start and each hour,
and runs it once that long has passed. So it keeps its schedule on a service that is restarted or released every day,
catches up after a stop, and is called late by that run and not by the last start.

**Run now** (`platform.maintenance`) runs a job once in this process, as its schedule would, and is audited as
`job_run`. It answers within ten seconds, or says the run goes on and puts it in the history when it ends. It is refused
while the job runs, and for upkeep during maintenance. The jobs that remove something kept (the purge, the prunes and
the expiries of drafts, notices and team messages), the digest and the demo purge run only on their schedules.

## Daily counts and trends

The **Daily counts** job counts, every hour, each Unit Instance's and the service's figures for today and yesterday in
the deployment's time zone (`VANTAGE_TIMEZONE`): who signed in and how many entries each trail gained, read from the
trail, and members, files and storage (or accounts, Unit Instances and the database's size), as the tiles count them.
Its first run after a start fills, from the trail, any of the last 30 days not counted since that day ended; members and storage start the
day it first runs. Counts older than two years go. The **Trends** tile on each home draws them over 30 or 90 days, with
today counted as the tile reads it, and the same figures as a table.

## The Database page

**Database** (`platform.view`) gathers the database in one place: its size against `VANTAGE_MAX_DB_BYTES` and the last
90 days of it, its health checks, its backups and restore drills, upkeep with **Run upkeep now**, the database tasks, the
schema and its migrations, and each schema upgrade with **Mark reviewed** (the home's waiting list and the notice of an
upgrade that lost rows or failed both point here). It restores, imports and downloads nothing
and takes no SQL: restoring is on the host ([Restoring from a backup](#restoring-from-a-backup)), and backups are
downloaded under **Backup and restore**.

## Settings, limits and announcements

Each of these is audited and kept, whole, in the settings history (ADR-0053). Every settings page ends with every
change, and each setting's **History** lists its own.

- **Settings** changes the service's names and the report handling line in place.
- **Limits** lowers file sizes, AI budgets, session controls and request rates below what the deployment allows (the
  variable is shown beside each). A value above it is refused. **Follow the deployment** gives a limit its deployment
  value back. Session and sign-in controls, and the two request rates, are asked for with a reason and approved by a
  second Vantage Administrator, who sees it under Waiting on you; the one who asked then applies it within 24 hours.
  Lowering a session limit ends or shortens the sessions it now rules out.
- **Announcements** posts a message for everyone from a start to an end (ten showing or waiting at most). In the Unit
  Manager console, Lead Unit Managers and Unit Managers post their own Unit Instance's (five at most), which only its
  members and console roles see.

## Vantage access to an organization

Staff never see inside an organization by holding a platform role. **Vantage Administrator console → Unit Instances → Ask for access** (or Vantage access) names the reason and the length (four hours by default, never more than a day). Its Lead Unit Managers approve or deny it in **Unit Manager console → Vantage access**; a Unit Instance can instead choose to be told rather than asked. Access is read-only, covers its units and the work shared with them (never member detail or private entries), ends on its own or when a Lead Unit Manager ends it, and every step is in both the organization's audit trail and the platform's. A request nobody answers lapses after a day.

## Upgrading from Vantage 4

5.0 uses a fresh schema and does not migrate 4.x data. On first start against a 4.x database file, the server moves it aside as `vantage.db.legacy-<timestamp>` and creates a new database; nothing is overwritten. Keep the legacy file if you need it on a 4.x build.

## Health

`GET /api/health` returns `{ ok, client }`, the client being the built client's hash, and exercises the database. Render polls it; a failing deploy never goes live. It says only whether the service answers.

**Vantage Administrator console → Operations** is the full report, for staff (ADR-0011). Each check is OK, needs attention or failing, and the Overview shows the worst of them:

| Check | Needs attention | Failing |
|---|---|---|
| Database size against `VANTAGE_MAX_DB_BYTES`: every page, what is still in the write-ahead log and free pages included | 80% | 100% (new records, uploads and attachments pause) |
| Free disk where the database lives | under 15% | under 5% |
| Schema against this build | the database is newer than the build | the database is older |
| Audit trail | forwarding off on MCEN, not connected, dropping entries, or an entry waiting more than five minutes to be sent | the chain does not verify |
| Backups | older than `VANTAGE_BACKUP_MAX_AGE_HOURS`, or none | |
| Email in the last day | any message failed, mail queued over six hours, or a provider chosen without its key (`RESEND_API_KEY` or `SMTP_URL`) | |
| Scheduled jobs | none running, overdue, or failing | |
| Database upkeep | the last run stopped, or none for twice `VANTAGE_DB_UPKEEP_HOURS` | the integrity check found damage |
| Sign-in | a CRL within 48 hours of its next update, a CA expired or within 30 days of expiry, revocation checking off, staff with no second factor | no CRL, an unreadable one, or one past its next update; every CA expired |
| Maintenance | on, or past its expected end | |
| Unit Instances | an active one with no Lead Unit Manager | |

The same page shows the build and when each build first served this database, and the scheduled jobs (runs, failures, the last error). The counts of runs and failures live in the process and start empty on each start; the saved runs stay (**Jobs**). **Database → Schema and migrations** lists every migration this build carries with when it ran and under which version, and **Database → Backups and drills** the last ten backups.

**Sign-in health** lists each revocation list with its issuer and next update, each trusted CA with its expiry, organization sign-in (with **Check the provider**, which reads the discovery document and keys fresh and is audited), the lockout policy, second-factor coverage and the last day's sign-ins and refusals. All of it is counts and dates; nobody is named.

## Retention

- Deleted records sit in a recycle bin for 30 days, then are purged by a job that runs every six hours.
- Sessions expire after 15 minutes idle (10 for anyone who holds a Vantage staff role) and 12 hours absolute (`VANTAGE_IDLE_MINUTES`, `VANTAGE_STAFF_IDLE_MINUTES`, whose old name `VANTAGE_OPERATOR_IDLE_MINUTES` is read only when it is not set, `VANTAGE_SESSION_HOURS`). Background polls do not count as activity.
- The audit log is append-only and never purged.
