# Security model

What the platform redesign added is assessed control by control in
[security/REDESIGN_ASSESSMENT.md](security/REDESIGN_ASSESSMENT.md), with its findings. Every result of CodeQL's
extended security queries is recorded with what was done about it in
[security/STATIC_ANALYSIS.md](security/STATIC_ANALYSIS.md), and the twice-monthly OWASP ZAP scan of the API in
[security/DYNAMIC_SCAN.md](security/DYNAMIC_SCAN.md).

## Identities and sessions

- Usernames plus a 15-character-minimum password, checked against common patterns, hashed with PBKDF2-HMAC-SHA256 (600,000 iterations by default, `VANTAGE_PBKDF2_ITERATIONS`, at least 210,000 in production), the FIPS 140 approved choice. Hashes made with scrypt by earlier versions still verify and are replaced the next time the person signs in. Verification runs off the event loop.
- Passkeys (WebAuthn, discoverable credentials) with the site hostname as relying party. Passkeys sign in without a password. `VANTAGE_PASSKEY_PROFILE=device-bound` (the MCEN default) takes only a passkey that stays on the device that made it: one its provider can copy to other devices is refused at registration, and one registered earlier no longer signs in. Removing a passkey ends every other session a passkey opened for that account.
- Organization sign-in over OpenID Connect (Entra ID commercial, GCC High or DoD, or any OIDC provider): code flow with PKCE, single-use hashed state and nonce, ID token signature and claims verified against the provider's published keys. It can be the only way in (`VANTAGE_OIDC_EXCLUSIVE`). See docs/cac-and-records.md.
- Authenticator app (TOTP, RFC 6238) as a second step for password sign-in, with eight single-use recovery codes. Each code is accepted once, and a code older than the last one used is refused. Setting up a new authenticator leaves the current one in force until the new one is confirmed.
- Sessions are random 256-bit tokens stored only as SHA-256 digests, in an `HttpOnly`, `SameSite=Lax`, `Secure` cookie. Idle timeout 15 minutes, 10 for Vantage staff (`VANTAGE_IDLE_MINUTES`, `VANTAGE_STAFF_IDLE_MINUTES`), absolute 12 hours, at most 8 active per user. A background poll (the notification bell) is marked as such and does not count as activity, so an open tab still times out. A person's own typing, clicking, scrolling and touching does count: the page reports it with one small foreground read (`GET /api/me/prefs`), at most once a minute and only on a trusted input event, so writing a long entry does not time out and a page nobody touches still does (`src/components/IdleGuard.tsx`). The client is told when the session will end and asks two minutes before. Before it asks, and again before it signs anyone out, it reads the deadline from the server without renewing it, because another tab may have kept the session going. A person signed out by the limit or by the server is put back on the page they were on when the same account signs in again in that tab; only the page's path is noted, in the tab's own storage, for one use within twelve hours, and nothing is noted for a person who chose to sign out (`src/lib/returnTo.ts`). Signing out in one tab signs out every tab of that browser. A tab left open also checks who is signed in when the person comes back to it and before it sends anything under a sign-in it has not seen: the same account keeps its page and its unsaved text, and for any other account the tab clears what it held and loads its start page (`src/lib/api/client.ts`).
- Lockout: three consecutive failures (a wrong password at sign-in, a wrong second factor, or a wrong password at a step-up or password change) lock the account for 15 minutes (`VANTAGE_LOCKOUT_ATTEMPTS`, `VANTAGE_LOCKOUT_MINUTES`). The count is kept in the database, so a restart does not lift it. Off MCEN, three wrong passwords at sign-in from one network address lock the account for that address only, and the account itself locks everywhere after five times as many from any mix of addresses. That per-address count is kept in memory and starts again at a restart. This makes it harder for someone who knows a username to lock its owner out everywhere, and does not prevent it: the account has one count for every kind of failure, and a wrong second factor, step-up or password change is held to three on that count. So where two or more wrong sign-ins from elsewhere already stand on it, the owner's first mistake at any of those locks the account everywhere. A completed sign-in, password step-up or password change clears the count. On MCEN (`VANTAGE_DEPLOYMENT_PROFILE=mcen`) every failure counts toward the account, wherever it came from, as AC-7 asks. The right password does not open a locked account; a passkey, a CAC or organization sign-in still does. A Unit Manager can unlock from the Accounts tab (except an account that also serves in another Unit Instance or runs the service, ADR-0009), and issuing a temporary password unlocks too. Each lock and unlock is audited.
- Notice and consent: `VANTAGE_CONSENT_BANNER=dod` shows the standard DoD Notice and Consent Banner before sign-in, and the server refuses to create an account or a session for a client that has not accepted it. `custom` shows `VANTAGE_CONSENT_TEXT`. Off by default, because it states the conditions of a U.S. Government system.
- Step-up: sensitive changes require confirming it is you within a 10-minute window (`sudo_until` on the session): the password, or the CAC the account carries (`POST /api/auth/cac/step-up`, which refuses somebody else's card and any card on an account with none linked). The dialog offers what the account can use; with neither, signing in again confirms. A card-only deployment refuses the password step-up. A password step-up is audited (`password_step_up`), naming the session it confirmed.
- Password change, a role taken away, ended or changed, membership change, MFA reset, and deactivation revoke the affected user's other sessions. A role given, or a unit joined, does not: either only adds authority, and each request reads the person's roles and memberships afresh, so it applies at once while they stay signed in (owner's decision, 18 December 2026).
- Every one of those transitions also advances the account's authentication epoch, in the same transaction (ADR-0035). A session stands only while it was opened under its account's current epoch, and a proof that was being checked when the account moved on (a password still hashing, a code challenge issued before a reset, a passkey answer) opens no session and confirms no step-up: a sign-in hears `401 credentials_changed`; a step-up or password change on a session that still stands hears `403 credentials_changed` and asks again. A second factor turned on while a password is checked is asked for.
- Work that waits on something outside the database before it writes or answers (a malware scan, a queued export, a drawn PDF, a database backup copy, an AI provider's answer, each page of a mailbox sync) asks again afterwards whether its session is live, without renewing it, by the same idle and absolute deadlines a request meets, and then decides its own access again on the account and scope as they are then (`liveSession`, `freshAuthority`, `freshPlatformAuthority`, ADR-0035). A file that waited is not kept, a drawn file or a backup copy does not leave, an AI answer is not handed back and a mailbox page is not stored when the answer has changed; nothing is audited as exported, backed up or given. An export whose reader has gone (their connection closed) is not drawn or audited.
- An organization sign-in completes only in the browser that began it: `/api/auth/oidc/start` sets a ten-minute `HttpOnly`, `SameSite=Lax`, host-only binding cookie (`__Host-vantage_oidc` over HTTPS), only its hash is stored with the state, and the callback checks the expiry, the binding and the console it returns to before the state is spent or any account is linked, provisioned or signed in (ADR-0035). A sign-in started under another host name for the server first moves, once (`moved=1`), to the configured address the provider returns to, so the cookie is set on that host.
- Accounts can be created in bulk from a roster only by a Unit Instance's Unit Managers, into that Unit Instance, after re-entering their password. Temporary passwords in the roster must meet the password policy, and every imported account has to set its own password before it can do anything else.

## Authorization

[security/PERMISSIONS.md](security/PERMISSIONS.md) lists every permission of the three tiers, what each starting role
holds, and every privileged route with who may call it. It is drawn from the code, and a test fails when it falls behind.

- A user always reads and writes their own records.
- Records have `visibility` of `private` or `unit`, and a `unit_id`. Only `unit` records in a unit where the reader holds `VIEW_RECORDS` are visible to others; `VIEW_MEMBER_DETAIL` opens a Marine's page; `MANAGE_RECORDS` edits shared entries; `COUNSEL` records counselings and award recommendations. A counseling is read on screen by that rule, and leaves Vantage as a document (its worksheet in print, its PDF, its export as a file) only for its Marine, its counselor and whoever may open that Marine's records (ADR-0027 §6a). An award keeps who recorded it (`recorded_by`), and a recommendation is never its subject's to edit, delete or move: its recorder changes it while it is shared with its unit and they hold `COUNSEL` there, and `MANAGE_RECORDS` applies as to any shared entry (ADR-0015).
- Permissions are a bitmask on roles, and roles belong to one unit. Authority flows down the unit tree, never up: a role in a command carries into every team beneath it, one position above that team's own role of the same rank, so a command leader outranks a team leader in the team. A role in a team confers nothing in the command above it.
- Members see an overview of their own team and of each command above it: the roster, the goals, and aggregate totals. Totals built from fewer than three contributors are withheld, and so is a unit's total from which a withheld team's could be worked out. That is decided for each range of dates on its own: an overview names nobody and shows no entry, but it does not compare one range with another, so it is no promise that nothing about one person's shared entries can be worked out from several ([LIMITATIONS.md](product/LIMITATIONS.md)). Shared records, member pages and dashboards still need `VIEW_RECORDS` or `VIEW_MEMBER_DETAIL` in that unit or a unit above it.
- Moving a Marine between teams needs `MANAGE_MEMBERS` in both teams and a higher position than the Marine in each. It runs as one transaction, is audited as `move_member`, revokes the Marine's sessions, and carries a role only where the mover may grant it, never one that reads records to an account the mover opened that has not signed in as its own (ADR-0013).
- A role is granted, invited or put on a join code only by someone who could have defined it: it sits below their own position and carries no permission they lack. Unit Leader moves only by ownership transfer.
- Enrolling an existing account skips that person's consent, so it never crosses a Unit Instance's edge. From the directory a leader enrolls only Marines they already lead (below them in a unit where they manage members), and the directory offers only those. By exact username, a leader who may manage a unit's members can add anyone already in the same Unit Instance (owner's decision, 18 December 2026); the person is told who added them and whom to ask to be removed. Nobody, Vantage staff included, pulls in an account from outside the Unit Instance: that person can be sent an invitation, in their notices or by link, or given a join code, and joins only by their own act, and the leader learns nothing of them but the username they typed. One exception: a Vantage Administrator naming the first Lead Unit Manager of a Unit Instance that has none seats that person in its top unit, because nobody in the instance is left to invite them (ADR-0010).

## Tenancy and the three tiers (ADR-0006)

A Unit Instance is what this section calls an organization ([ADR-0007](engineering/ADR/0007-mcen-enterprise-deployment-and-unit-instances.md)). A deployment shares one database among many Unit Instances (`VANTAGE_TOPOLOGY=shared`), or holds exactly one (`dedicated`). With `dedicated`, a temporary trigger on the database connection refuses a second one, whichever path tries to found it. Under the MCEN profile, self-registration and self-service Unit Instances are held off, and the Vantage Administrator console cannot turn them back on.

- **Organizations are tenants.** Every unit belongs to exactly one organization (`units.org_id`), enforced by database triggers as well as in code: a new unit inherits its parent's, a top-level unit founds its own, and no unit moves between organizations or changes the one it is in. A suspended organization's units confer nothing.
- **Platform roles** (Vantage staff: Lead Vantage Administrator, Vantage Administrator, Vantage Support, Vantage Auditor; stored as `owner`, `admin`, `support`, `auditor`) run the service and confer no unit permission. The platform API (`/api/platform`) answers only on the Vantage Administrator console's host and requires a recent password confirmation on every call. Granting a staff role needs another Lead Vantage Administrator and a second factor on the account; support cannot reset a Lead Vantage Administrator's credentials.
- **Unit Instance roles** (Lead Unit Manager, Unit Manager, Records Officer, Unit Auditor; stored as `owner`, `admin`, `records`, `auditor`) run one Unit Instance's structure through `/api/orgs/:orgId`, which answers only on the Unit Manager console's host. A Unit Instance another person holds no role in is answered as not found. Each Unit Instance permission confers one structural unit permission in every unit of the instance (`ORG_STRUCTURE_GRANTS`: members, units, roles, and view), never `VIEW_RECORDS`, `VIEW_MEMBER_DETAIL` or `EXPORT_DATA`. Unit Managers can staff any role below Unit Leader without holding it. A unit created through Unit Instance authority alone is led from above, not by its creator. The Unit Instance export is its structure only. The rules that keep Unit Managers scoped and stop anyone elevating themselves are in the next section.
- **Vantage access** is the only way staff see inside an organization: a request with a reason and a length (15 minutes to 24 hours), approved by a Lead Unit Manager unless the Unit Instance chose to be told instead; read-only (`VIEW_UNIT`, `VIEW_RECORDS`, `VIEW_AUDIT` in its units); ended by expiry, by a Lead Unit Manager, or with the staff member's last platform role; audited in both trails. A request unanswered for a day lapses.
- **Time-bound grants.** Unit and organization roles can be granted until a date. Authority is computed per request and ignores an expired grant at once; a sweep every minute removes it and records the end in the audit trail.
- **"Why can they?"** explains, for each unit, every source of a person's permissions: the role and where it was granted, inheritance down the chain, unit leadership, Unit Instance roles, Vantage access, with end dates.
- **The roster feed is organization-scoped.** An extract changes only accounts that belong to that organization or to none; leaving an organization's roster ends its memberships and releases claims, and the account is deactivated only if it belongs to no other organization. A return restores the memberships the feed ended, and the leadership of a unit the person led while nobody has been named in their place.
- **Credential resets are Vantage support's,** because an account can belong to several organizations. A Unit Instance's Unit Managers may unlock and sign out their own members; an account with authority beyond the organization is unlocked only by Vantage support or by its own reset link (ADR-0009).
- Opening or listing another person's records is audited (`view_member`, `view_record`, `list_records`, `view_readiness`, `build_report`, `export_*`) with actor, subject, unit, IP. A list read again within five minutes is audited once. A figure or a count shown without the entries behind it is not audited: the figures of `/api/metrics`, Career's tiles and the task count in the menu.

## Vantage Administrator and Unit Manager (ADR-0010)

[ADR-0010](engineering/ADR/0010-vantage-administrator-and-unit-manager.md) names the roles and closes the ways either tier could widen its own reach. Stored role keys, permission keys and API paths are unchanged; only the names people read changed.

- **Permissions decide.** Every check asks for a permission from the platform or Unit Instance catalogue (`shared/permissions.ts`), never for a role name. `tests/server/roleModel.test.ts` drives every role of both catalogues against the console routes its permissions open, and the ones they do not.
- **Unit Managers are scoped to their Unit Instances, and only while they belong to them.** A Unit Instance role confers authority only while its holder is a member of a unit of that instance (`seatedOrgRole` in `server/authz/scope.ts`). Leaving the last unit ends the role, audited as `org_role_ended`; a move between units of the same instance keeps it. A roster separation ends it too; the roles are kept with the separated memberships, and the feed's restore gives both back (`org_role_restored`) unless a role's end date has passed. Taking someone else who holds a Unit Instance role out of their last unit needs `org.owners`, by removal or through the feed, where an extract run without it holds them back as a conflict (`assertMayEndInstanceRoles`, `holdBackRoleHolders`). Leaving or archiving your own last unit does not, and no path takes out the instance's last Lead Unit Manager. Owner counts, notices and console sign-in count only holders who are still members.
- **No Unit Manager elevates themselves.** Nobody grants, extends or changes their own Unit Instance roles. Nobody gives themselves, through Unit Instance authority, unit authority the chain of command has not given them, by whichever door: granting themselves a role, naming themselves a unit's leader or taking it by transfer, redeeming their own join code or invitation, or widening a role they hold (`guardSelfReach` in `server/services/org.ts`, code `self_grant`). That covers roles that only make units or manage members as well as roles that read records, since making a unit and leading it reaches the same records. Nor does anyone set a new end date on a unit role they hold, unless the chain of command gives them full unit authority there. This holds for Lead Unit Managers too; another Unit Manager, or the unit's chain of command, grants it, and the audit trail shows who. Linking or changing the CAC (EDIPI) of someone else who holds a Unit Instance role is a Lead Unit Manager's (`org_permission`), so a Unit Manager cannot link their own card to a Lead Unit Manager's account. Each check runs before anything is written. Platform authority is out of reach: `/api/platform` refuses anyone without a platform role (`not_staff`).
- **No Vantage Administrator makes themselves a Unit Manager.** A Vantage Administrator never names themselves a Unit Instance's Lead Unit Manager, in the create form, in "name a Lead Unit Manager", or in a provisioning manifest (`self_grant`). Holding `platform.orgs` no longer bypasses the self-service switch, or its per-person limit, on creating a top-level unit. Under `mcen`, where self-service is always off, staff found Unit Instances only in the Vantage Administrator console or from a manifest, which gives them no role in it; a legacy deployment that turns self-service on lets staff found one as anyone may. A Vantage Administrator names a first Lead Unit Manager for a Unit Instance that has none; someone not yet a member is seated in its top unit (start reason `manager_assigned`).
- **Vantage Administrators assign Unit Managers** (`platform.managers`, decided 2026-10-08). They add and remove Lead Unit Managers and Unit Managers in any Unit Instance at any time: never themselves, members of the instance only, never its last Lead Unit Manager. The person and the instance's Lead Unit Managers are told, and every step is in both the instance's audit trail and the platform's.
- **Vantage support on an account is visible to the Unit Instance.** A temporary password, a second-factor reset, an EDIPI correction, deactivation and reactivation are written into the audit trail of every Unit Instance the person belongs to (`vantage_account_support`), and where they hold a Unit Instance role or lead a unit there, its Lead Unit Managers are told. Where the account holds authority (any platform role, a seated Unit Instance role, or a unit it leads), the first three also need a second member of Vantage staff (ADR-0013): one asks with a reason, another holder of account support who is neither the one asking nor the account approves (a Lead Vantage Administrator when the account is staff), and the one who asked makes the change once within 24 hours, the approval used in the same transaction. Every step is audited as enterprise administration and both trails name the approver. Authority the account gave up in the last 30 days still counts. A staff member who changed an account's sign-in may then give it authority (decided 2026-10-11): both steps are in the audit trail under the same actor, and a new Unit Manager or Lead Unit Manager is told to the instance's Lead Unit Managers. `scripts/recover-operator.ts` on the server stays the break-glass way back in.
- **Known limits, and what ADR-0013 closed.** A Unit Manager who creates or seats accounts can no longer give those accounts a role that reads records, a Unit Instance role or a unit to lead until each has signed in as its own person ("Until proven", next section). Unit leadership now ends with the leader's membership. Proof is still whatever the account's own CAC or organization sign-in established; CAC-only sign-in under MCEN, one card per person, is what makes it strong. ADR-0010 lists the rest.
- **The first-run exception.** Setup makes one account Lead Vantage Administrator, the first Unit Instance's Lead Unit Manager and the leader of its top unit. [deploy-mcen.md](deploy-mcen.md) gives the hand-off that ends the dual hat.

## The Vantage Administrator console (ADR-0011)

[ADR-0011](engineering/ADR/0011-vantage-administrator-console-operations.md) adds the operations pages.

- **Every page checks its permission on the server.** Operations, sign-in health, feature flags and the
  maintenance window are `platform.view`; changing a flag is `platform.settings`; starting, ending and
  running database tasks is `platform.maintenance`; the audit trail and its export are `platform.audit`.
  All of `/api/platform` needs staff and a recent step-up.
- **Maintenance is its own act.** It needs `platform.maintenance` and a reason, is audited with the reason,
  expected end, duration and note, and tells the other staff. `PUT /api/platform/runtime` refuses it.
  The reason stays with staff; everyone else reads the message.
- **No statement is typed in.** Database tasks are a fixed list; compacting runs only during maintenance
  and only with room on the disk. Each run is audited.
- **The audit export is audited** (`platform_audit_exported`, with the filter and row count). Above
  50,000 rows it is refused with a request to narrow the dates, never cut short. Its CSV writes a cell a spreadsheet would run as a formula as text (`shared/csv.ts`).
- **Checking the organization sign-in provider** is `platform.settings`, reaches only the configured issuer
  and the keys it names, and is audited (`oidc_checked`).
- **Least visibility.** No operations read touches a record, comment, file or work item, and sign-in
  health is counts. Recent email names recipients only to `platform.email`; who took a backup only to
  `platform.data` and `platform.audit`. `tests/server/adminConsole.test.ts` checks that a marker written
  into a Unit Instance's records reaches no platform read.

## The Unit Manager console (ADR-0012)

[ADR-0012](engineering/ADR/0012-unit-manager-console.md) adds unit-scoped administration.

- **Every route checks its permission on the server.** Configuration is `org.config` (Lead Unit Managers
  and Unit Managers); reading it is `org.view`; the roster and configuration exports are `org.export`;
  the audit trail and its export are `org.audit`. Another Unit Instance's routes answer 404. All of
  `/api/orgs` needs a recent step-up, and so does an `/api/org` change that rests on the same Unit Instance authority
  (ADR-0040). `tests/server/unitManagerConsole.test.ts` and
  `tests/server/roleModel.test.ts` drive every Unit Instance role against them.
- **Unit configuration never reaches enterprise controls.** No setting it holds touches sign-in, sessions,
  attachments or audit. Settings show what Vantage sets, read-only, without secrets or host names. The one
  workflow setting, how long a claim holds, is bounded (4 to 336 hours), refused outside its bounds and
  clamped on read.
- **Configuration stays inside its Unit Instance.** A billet or training requirement names only the
  instance's own units; the service refuses another instance's unit without saying whether it exists, and
  database triggers (migration 020) refuse it as `cross_instance`. A configuration file from another
  instance brings its catalogue, never a reference to that instance's units, and never removes or
  overwrites anything.
- **Duty scoring versions cannot be rewritten.** The database refuses any change to a published version,
  a version out of order, withdrawing one in force, and bringing back a withdrawn one. A version takes
  effect tomorrow or later, after every version not withdrawn, so it never rescores duty already stood and
  can always be withdrawn before it applies. Publishing and withdrawing are audited with the reason.
  Deleting a row by hand is not blocked by a trigger, since restore and the demo reset delete rows.
- **Duty is scored by the server, never by the request or a file.** A duty's hours, days, conditions,
  scoring version, calculated points and review status are worked out or set by the server; the API and an
  import drop any the caller sends. An approved or rejected duty is refused any edit, delete, move or undo
  (`duty_decided`), and the table's CHECKs hold a decision to its reviewer, time and reason. A leader records
  duty for a Marine only where they hold Counsel members over them; the Marine cannot change it. One's own
  duty goes only in a unit one serves in, never one that Counsel inherited from a parent unit reaches (create,
  edit, move, import and an import's undo alike). A duty, its type and its scoring version stay in one Unit Instance (triggers,
  migration 031); moving an activity to Duty carries nobody else's comments or files across an instance, even
  from an activity in no unit. The form's options, and the Duty report about oneself or a Marine, give only
  the types of an instance the caller serves in and what its versions score, never who published them or why; an
  import row searches only the duty types of an active instance its owner serves in now (ADR-0023).
  A configuration file never loads a scoring version that would reach back over duty already stood.
- **A file is exactly as reachable as the record it hangs on** (ADR-0025). Listing and downloading a record's files
  takes `canRead` on the record; adding one, correcting what it is or its description, and removing one take `canEdit`
  as well. A counseling's files are narrower: they also take what taking its worksheet out takes
  (`takesOutCounseling`, ADR-0027 §6a), so a reader who holds only `VIEW_RECORDS` neither lists nor downloads a signed
  copy. There is no permission for files alone, a file's id under another record or record type is not found, and
  an upload's authorization is decided before its body is read, whatever type the body is declared as, and again
  after the malware scan: the session that sent it must still stand, and the caller's roles and memberships are read
  afresh, so a sign-out, a deactivation or a role removed while the scanner holds the file leaves nothing stored. A
  training's files are its evidence: each says what it is (certificate, transcript, completion or qualification
  document, roster) and the trail records adding, correcting, removing and anyone else's opening of one by the file's
  id, never by its name or description. A file the scanner rejects is recorded by what the scanner found, not by its
  name. A person's own export carries the files they added; for one on somebody else's record it says what the file is
  only while they can still open that record.
- **Duty review is decided by one rule, on the server** (ADR-0024). `dutyReviewOptions` says who may approve,
  return, reject, reopen or set the points of a duty; `reviewDuty` enforces it and every duty read carries its
  answer, so a page offers only what the server will take. Reviewing takes Review duty and View shared records in
  the duty's unit, both held through the chain of command: Vantage access and Unit Instance authority never
  complete it, so a Vantage Administrator or a Unit Manager reviews nothing by that office. Points other than the
  calculated ones take Override duty points and a reason, at approval or afterwards. **Nobody returns, rejects,
  reopens or sets the points of their own duty.** Approving one's own, at its calculated points only and never once
  it is frozen, takes Approve own duty, a named-only permission: no standard role carries it, a unit's leader and
  full unit authority do not include it (`FULL_UNIT_AUTHORITY`, `has()`), and nobody gives it to themselves by a role
  granted to oneself, a permission added to a role one holds, a role raised to reach the units beneath, or one's own
  join code or invitation (`self_grant`). A role names it when the role is made and never afterwards
  (`named_when_made`), so nobody edits a role they may yet be handed into approving their own duty; and it counts only
  from a role someone else granted (`grantedByAnother`, read in `scopeFor`), never the unit's default or Unit Leader
  role, so a grant row written by any other path confers nothing. A decision carries the duty's version and is refused if the duty changed
  (`stale`). No review scores a duty again. Each decision is written with its `duty_reviews` row and its audit entry
  in one transaction; the history is never rewritten (triggers), stays in its duty's Unit Instance, and a reviewed
  duty does not leave that instance or move back to an activity. Reasons are kept on the duty and its history, never
  in the audit trail or a notification, so a retention schedule can clear them; an anonymized duty is closed to
  review, and nobody may type the retention notice as a duty's words to close their own. A file never brings a review in, and an import's undo never restores one.
- **A card's number is shown only to those who manage accounts.** An account made from a CAC, or from the organization's
  sign-in, has `edipi-` and the EDIPI as its username. It is printed where EDIPIs are: the Unit Manager console's People,
  unit roles, sign-in details and personnel feed, and the account pages of Vantage staff. The person picker, discussions,
  the search for someone to enroll, a support ticket's messages, the list of who runs a Unit Instance, the instance's
  structure file, a person's own pages and the name of a file they take of their records never print it, and no search
  of theirs finds anyone by it. One step reads it: a leader who invites or adds somebody by username, and types the whole
  of it, is told that person's name when they are in the same Unit Instance, as for any username. For anyone else the
  answer repeats what was typed. A comment written while the picker still offered it reads as the person's name.
- **Exports are audited and minimal.** The roster CSV carries names, ranks, units, billets and roles, never
  EDIPI, email or records (`organization_roster_exported`); a username made from a card, which is the
  EDIPI, is left blank, and the instance's audit pages, search and export leave it out too. The audit export is filtered, refused above
  50,000 rows and audited (`organization_audit_exported`); its CSV writes formula-like cells as text.
- **The audit chain check stays within the instance.** It says whether the service's chain holds and how
  many entries are the instance's own, never the service's count or which entry broke it. Entry numbers
  are the service's, so their gaps show that other instances are active, not what they did.
- **Unit roles are granted through the existing `/api/org` routes**, so ADR-0010's self-grant and
  record-reading rules apply unchanged.

## Security audit and least privilege (ADR-0013)

[ADR-0013](engineering/ADR/0013-security-audit-least-privilege.md) closes the findings that
[ADR-0008](engineering/ADR/0008-unit-instance-data-isolation.md) and
[ADR-0010](engineering/ADR/0010-vantage-administrator-and-unit-manager.md) left open.
[docs/security/ASVS.md](security/ASVS.md) maps the result to OWASP ASVS 5.0.0.

- **Three audit categories.** Every action is catalogued (`shared/auditCatalog.ts`) as user activity, unit
  administration or enterprise administration, and each entry seals its category into the chain when it is
  written. Both trails filter by category and export it. Entries from before migration 021 are not rewritten;
  they read in their action's category. A test scans the server and scripts so no action goes uncatalogued.
- **The audit log is append-only in the database.** Triggers refuse any change or removal (`audit_append_only`,
  answered as 403). Only three things lift them, each inside one transaction that puts them back before it
  commits: removing an expired demo workspace, loading an instance archive into a fresh instance, and
  `scripts/start-over.ts`. Retention, disposition and erasure never touch the audit log.
- **Anchors outside the server.** Each day something was written, the chain's head (seq, hash, count) is written
  into the chain as `audit_chain_anchored`, so it leaves the host with the syslog or stdout copy. Holders of
  `platform.audit` check a kept anchor in the console (`POST /api/platform/integrity/verify`); every check is
  audited, and a failed one tells every Lead Vantage Administrator.
- **What is audited.** Besides what was before: failed sign-ins (`login_failed`; a name that matches no account is
  not recorded), refusals at the administration routes (`access_denied`, once in ten minutes per person, route and
  code; made-up addresses under a console's own guard count as one refusal, which names the first address asked
  for, cut short; never for a step-up, a 401 or the boundary, which audits itself), counseling amendments by field name,
  unit role edits by the permissions added and removed, new releases, each schema migration (every one this
  build runs, however old the database it starts on), owners named in configuration, revoked invitations, and the
  person who restored an instance archive.
- **A second staff member for a takeover.** A temporary password, a second-factor reset or a CAC change on an
  account that holds authority needs another holder of account support to approve it first (see Vantage
  Administrator and Unit Manager, above). This is the recommended "Second staff member" option. Open: whether MCEN
  requires a particular approver (INFRASTRUCTURE_QUESTIONS I-31); until it is decided, a second staff member
  approves. Authority the account gave up in the last 30 days still counts, so removing it, changing the sign-in and
  giving it back still needs the second person. The staff member who changed an account's sign-in may then give it
  authority, on the record (decided 2026-10-11).
  `scripts/recover-operator.ts` on the server is the break-glass path.
- **The support delivery log.** Vantage support sees every delivery. A unit's support queue sees only the
  account's own sign-in, reset and address-confirmation mail, with status and time, never subjects, addresses,
  errors, or sign-in details another Unit Instance sent.
- **Leadership needs membership.** A unit's leader leads it only while they belong to it. Ending that membership,
  by any path, ends the leadership, on the record (`unit_leader_ended`), and the Lead Unit Managers are told. A
  leader archiving the unit only they belong to closes it, and nobody is asked to name a leader. A roster restore
  gives the leadership back while the unit is still unled (`unit_leader_set`); otherwise the Unit Leader role is
  not given back either.
- **"Until proven"** (decided 2026-10-09). An account a Unit Manager created or invited (account import,
  invitation or join code, its first unit apart from one it founded itself) gets from that same person no role
  that reads records, no Unit Instance role and no unit to lead until it has signed in with its own CAC or the
  organization's sign-in. Refused as `unproven_own_account`; another Unit Manager or the chain of command can
  grant it. A role a code, invitation or import carries is held back (`unit_role_withheld`) and the person still
  joins. The unit's default role is held
  back the same way when it reads records, and a move carries no such role to them. Widening a default role to
  read records is refused as `self_grant` unless the editor leads the unit or the chain of command already gives
  them that reach, since every account they open would receive it.
- **Separation of duties.** The Vantage Administrator console's **Separation of duties** page (`platform.audit`,
  read-only) lists dual-hatted accounts, Unit Managers in several instances, leaders who are not members, and
  unproven accounts holding roles from whoever opened them.
- **Console reads are limited** per person: `VANTAGE_CONSOLE_READS_PER_15_MINUTES` (1800 by default) for `GET`
  requests to `/api/platform` and `/api/orgs`, answered 429 `reads_throttled` beyond it.
- **Privileged routes are inventoried.** `server/authz/privilegedRoutes.ts` lists every mutating and bulk-export
  route of the platform, `orgs` and `org` routers with its permission, step-up and audit actions;
  `tests/server/privilegedRoutes.test.ts` holds the routers to it and checks an ordinary member is refused on each.

## MCEN operations (ADR-0014)

[ADR-0014](engineering/ADR/0014-mcen-operations.md) tracks each Unit Instance's version, upgrades, health, backups
and restores, keeps backups apart from data exports, and makes a restore privileged and audited.

- **Who sees what.** Instance operations is `platform.view`; who authorized a restore is shown only to holders of
  `platform.data` or `platform.audit`. Backup and restore, with each restore's undone changes, is `platform.data`.
  Marking an upgrade reviewed is `platform.maintenance`; withholding a feature is `platform.settings`. A Unit
  Instance's own operations are `org.view` in it, and show the service's checks only as one status and no Vantage
  staff account's id.
- **A restore runs on the host, never through the app.** `node scripts/restore.ts` needs `VANTAGE_RESTORE=1`, the words
  `REPLACE-DATABASE`, an active Lead Vantage Administrator by username and a reason, and refuses while anything
  holds the database open. It checks the backup's integrity, schema, chain key and every audit entry, refuses a
  backup of another database unless told (one that names no database is this one's only when this trail holds its
  newest entry), keeps the database it replaces (owner-readable only from its first page), signs everyone
  out, drops the backup's sign-in links and queued mail and cancels open support and limit approvals. The service
  audits it as `database_restored` in the platform trail and every Unit Instance's at its next start, and tells
  staff, every Lead Unit Manager and the authorizer. Who must approve a restore beyond that is I-35.
- **Replacing the database by hand is caught.** The service notes the newest audit entry its database holds
  beside it. A database that no longer holds it, without a run of `node scripts/restore.ts`, is audited as `database_replaced`,
  shown on every Unit Instance's health for 14 days and told to staff and the Lead Unit Managers. The note is
  on the same host, so it stops mistakes and old procedures, not someone who holds the host; the off-host audit
  copy is the evidence against that (ADR-0013 §3).
- **Upgrades that lose rows are not quiet.** Rows lost that no migration declared, and a migration that fails,
  are audited (`upgrade_rows_lost`, `upgrade_failed`) in the platform trail and each affected Unit Instance's.
- **Data exports never restore, and backups never import as data.** Every data import refuses a database file
  or the service archive; the service archive import refuses a data export. `shared/dataTransfer.ts` lists every
  export and import, held to the routers by a test.
- **Withholding a feature only takes away.** A feature withheld from one Unit Instance is refused there on the
  server (attachments and spreadsheet intake, checked after the unit's own scope so the refusal says nothing
  about another instance), and never turns on what the service has off.

## Core record architecture (ADR-0015)

[ADR-0015](engineering/ADR/0015-core-record-architecture.md) keeps each kind of record in its own store, lets an
owner move an entry between activities, awards and training with lineage and undo, and reads the timeline on request.

- **Only the owner moves an entry,** and only one that is theirs alone. A move is refused (403) for someone else's
  entry (`owner_only`), one frozen when a membership ended (`frozen`), an activity drawn from a financial case
  (`drawn_from_work`), an award a leader recorded (`recorded_by_other`), one a legal hold covers (`legal_hold`), and
  one its owner may no longer place where it sits (`placement`). Someone who may not read the entry is refused as
  when opening it, and an entry in someone else's recycle bin is not found. A stale version, a duplicate activity, an
  undo with nothing to undo, and a file whose entry moved while it was being scanned (`record_moved`) are 409s.
- **A correction on a move files nothing.** It cannot set a project or a value type; those are checked when the
  entry is edited. An undo keeps the entry's project only while its owner may still file under it.
- **A move never changes where an entry sits.** It keeps its owner, unit and visibility. An undo takes the entry's
  current place, not the one in its snapshot, so it never carries back across a boundary what was added after.
- **What an entry said before is its owner's.** Anyone who may read the entry sees that it moved, from where and when.
  The row as it stood and the reason for the move are its owner's only, and are in their personal export. The
  instance archive carries the lineage; destroying or anonymizing a record removes its whole chain, unless a legal
  hold covers its owner, a record type the entry has been or the whole instance. A chain kept under a hold is
  evidence only: nothing in it is read back through the lineage or undone, so a hold never reverses an
  anonymization. It goes at the first recycle-bin purge after the hold is released. An anonymized award no longer
  names who recorded it, nor an anonymized counseling who counseled or amended it, on a page or in an exported file.
  What an import kept about such a record goes with it (ADR-0019).
- **Audited at both ends.** `record_moved` and `record_move_undone` are written against each end, each naming the
  other, as user activity in the entry's unit.
- **Read, never stored.** The timeline and the list of entries that may belong elsewhere are worked out from the
  person's own records each time they are asked for. Neither shows anyone else's records.
- **Nothing moved on upgrade.** Migration 023 moves no row; each Marine moves what they choose ("Marine confirms",
  decided 2026-10-17).

## Reports and printable output (ADR-0020)

[ADR-0020](engineering/ADR/0020-reports-printable-output.md) builds every report as one document that the screen, the
print page and every file are drawn from.

- **Whom a report may be about is decided before anything is read** (`resolveTarget`): the reader, always; a Marine
  only where the reader may open their records (`VIEW_MEMBER_DETAIL` and a higher position), from what they shared
  with the units of one Unit Instance where the reader opens them (`subjectUnits`, ADR-0050); a unit only with
  `VIEW_RECORDS` there (Personnel also `MANAGE_MEMBERS`), from what is shared with it and the units beneath it. A
  Marine named in another Unit Instance is refused (`cross_instance`). Figures by Marine in a unit's report need
  `VIEW_MEMBER_DETAIL`, and are left out, with a note, without it.
- **Taking a file is its own permission.** A CSV, workbook or JSON of anyone else's records, and any file of a unit's
  report, needs `EXPORT_DATA` in every unit it reads; a Marine's PDF needs only opening their record in each of them.
  Viewing and printing need no export permission. The answer says which files the reader may take.
- **Audited.** `view_report` for a report about anyone else, `print_report` for every print, `export_report` for
  every file, each with the report, format, period, rows and the Marine or unit. The export route is a bulk route in
  the privileged-route sweep.
  A written JEPES or FITREP report shared with a unit is logged as `view_report` too, on the report and on each saved
  revision, when anyone but its author or the Marine it is about opens it.
- **Never a counseling's words.** Counselings are listed by date, type, counselor and follow-up only.
- **Files cannot carry formulas.** CSV cells that start like a formula are written as text; the workbook writes
  inline strings.
- **The handling line** on every page and file is a Vantage Administrator setting (`reportMarking`, default "Working
  paper"). It is the first row of a report's CSV, the second row of a workbook's About sheet and the `marking` of the JSON. The marking MCEN requires is MCEN's to give.
- **A saved report keeps choices, never data,** is checked as a run is, is shared only with a unit the person reads,
  names no Marine when shared, and is run with the reader's own authority. Only its owner changes it.

## Financial error reports (ADR-0021)

[ADR-0021](engineering/ADR/0021-financial-error-reports.md) files the error reports a unit is sent and compares them.

- **Decided on the server before anything is read** (`readerOf`, `filerOf` in `server/services/errorReports.ts`).
  Reading a unit's error reports needs `VIEW_RECORDS` there. Filing or withdrawing one also needs
  `CREATE_SHARED_WORK`, and is refused where Vantage has withheld spreadsheet intake from the Unit Instance (told only
  to someone who could file there). Figures and rows by Marine need `VIEW_MEMBER_DETAIL`; without it a row shows the
  owner as the report wrote it and names no Marine, and no response (figures, the oldest, the preview's sample) carries
the matched Marine's id. A unit reads the series filed for it and for each unit beneath whose shared records the reader
may view (a role at position 0 reaches no lower), never above. A row links to a case in the queue only when the case
came from the same report (`sameReport`, as the import decides).
- **One Unit Instance.** A report, its kind and the upload it was read from are one instance's: the service refuses an
  upload or kind from another (`assertSameInstance`, 404 for a kind), and migration 029's boundary triggers refuse the
  row in the database. `instanceBoundaryViolations` counts any that exist.
- **The upload is the intake's.** Size, quota, magic bytes, malware scan, quarantine and rejection, sheet limits and
  identifier rules all apply; formulas are read as saved values and macros never run.
- **Never overwritten.** A filed report and its rows are append-only (triggers refuse UPDATE and DELETE outside the
  demo database). A withdrawal needs a reason (CHECK) and is final (trigger). The same file twice in a series, or a
  second report for one day while the first stands, is refused.
- **Audited.** `error_snapshot_filed`, `error_snapshot_withdrawn` with the reason, `view_error_report` for every
  overview, comparison, drill and refused-rows read with what was read, and the unit-configuration family for kinds of report. Taking
  the comparison as a file is the report center's (`export_report`, `EXPORT_DATA`), a bulk route in the
  privileged-route manifest, as are the console's routes for kinds of report.

## Case diagnosis and guidance on file (ADR-0022)

[ADR-0022](engineering/ADR/0022-case-diagnoser.md) diagnoses every case by rules and keeps the guidance it cites.

- **No AI in the diagnosis.** `shared/caseDiagnosis.ts` is pure: no network, clock or database. It works with AI off,
  and the case brief only drafts on top of it, as inference.
- **Read with the reader's own authority.** A diagnosis is built for the person reading the case, from what they may
  see. What the unit's error reports say about the case needs `VIEW_RECORDS` in its unit and carries no owner. A
  validated example is offered only to a reader who may open its case; a console reader who may not sees what it shows
  and not which case it was.
- **Who writes guidance.** Official policy and system guidance: `platform.settings`, step-up, the enterprise audit
  family. Command SOPs and SME workflows: `org.config` in the Unit Instance, step-up, the unit-configuration family;
  each names who approved it. An example: a leader of the case's unit (`REASSIGN_WORK` or `MANAGE_RECORDS`) who did not
  resolve it, only for a resolved, verified case with a decided cause. All are in the privileged-route manifest, and a
  member with no Unit Instance role gets 404 from the console's routes.
- **Never overwritten.** Triggers refuse any change to an entry's words, a second retirement and any deletion (outside
  the demo database). A new wording retires the old one in the same transaction.
- **One Unit Instance.** A command's guidance reaches only its own instance's cases. An example and the case it cites
  are one instance's; migration 030's boundary triggers refuse a row otherwise, and `instanceBoundaryViolations`
  counts any that exist.
- **Inference never passes as policy.** Every recommendation carries its source's rank, which nothing raises; a reading
  from words alone ranks as inference and nothing is built on it; the limits say when no official guidance is on file.

## Unit analytics (ADR-0028)

[ADR-0028](engineering/ADR/0028-unified-analytics.md) adds the Unit dashboard's casework, duty, training and personnel
analytics and the records behind each figure (`server/services/unitAnalytics.ts`).

- **Decided before anything is read.** The unit must exist (404), and the reader must view its shared records
  (`VIEW_RECORDS`, 403). A unit beneath it is read only where the reader views its records too, so a role at position 0
  reads its own unit. Unit Managers and Vantage staff without an approved read grant are refused; with one they read
  what the grant's permissions show: no figures by Marine, and the roster as its Roster page shows it.
- **Shared records only.** Cases, duty and training shared with the units read; never private entries, drafts or
  another Unit Instance's records.
- **Names follow `VIEW_MEMBER_DETAIL` in the record's unit.** Without it, a case's holder, a duty's or a course's
  Marine are not named, duty load is by unit, and the training standing is counts with no list. A Marine not named is
  listed under a number, never their account id, which the roster would put a name to. A duty a retention
  schedule anonymized names nobody and has no title. The Personnel section lists Marines exactly as the Roster page and
  the personnel report do (`personnelRoster`), so its count is theirs. A drill links to a Marine only where
  `detailUnitsFor` allows, never to the reader themselves or a deactivated account, and to a case only for a member of
  its unit (`readable()`). A Marine who trained is named by the courses the reader may see by name, and only those are
  added to their line.
- **Bounded.** A window of real calendar days, at most 731 of them; a drill lists at most 200 records, with the count of all; the visual, bar
  and series are checked against the section's own (404 otherwise), and query strings are length-limited.
- **Audited.** `view_unit_analytics` for each read and `drill_unit_analytics` for each drill (section, bar, window,
  records listed); a drill naming Marines' duty, training or training standing also writes `list_records` per Marine,
  deduplicated within five minutes. The browser reads each once and does not repeat it on focus or failure.
- **Charts carry no new data.** The kit draws what these routes, the metrics routes and the report center already
  return; the personal analysis drills from its own ledger without a request.

## Workflow messages and notices (ADR-0031)

[ADR-0031](engineering/ADR/0031-workflow-messages-and-notices.md) keeps what is said on the record or work case it is
about, never in a chat, and gives every notice the record it is about (`server/services/comments.ts`,
`server/services/notifications.ts`, migration 038).

- **Who may speak is one rule** (`speaks()`). Writing a comment, asking a question or for a review, answering, being
  asked, being named, being offered in the person picker and being told of a new comment all take an active account
  that reads the record by its own access, on a record neither frozen nor anonymized, and that belongs to the record's
  Unit Instance (`scope.orgIds`), or is its Marine on a record that is private, has no unit, or is in an instance they
  still belong to. Permissions are recomputed without Vantage access (`ownScope` in `server/authz/scope.ts`), so
  Vantage staff reading through an access grant never speak (ADR-0010). Anyone else who reads the record reads its
  discussion and is refused a write (403 `not_a_speaker`); a frozen or anonymized record's discussion is closed (403
  `discussion_closed`). A counselor is told of new comments only while they still counsel its Marine
  (`stillCounsels`). Removing someone else's comment takes `MANAGE_RECORDS` in the record's unit, by one's own access.
  Only the person asked answers a request, and only its author withdraws it.
- **Mentions stay inside the Unit Instance.** A name is looked up only among the record's Marine and the members of its
  Unit Instance, never the whole service, and kept only where that person speaks; while a counseling is a draft or in
  review, only its counselor and its Marine can be named or asked. `@username` exactly, or a first and last name run
  together when exactly one such person matches; never after a letter, digit or name character, so an e-mail address is
  no mention. Someone whose username was made from a card is written by name (`@SamVanDyke`), with four characters of
  the account's id after it (`@SamVanDyke.3fa9`) where the name alone would not say who. A message names at most 10 people, refused (400) rather than cut. The answer says who was told and which
  names were not, never why.
- **Each workflow's rules are the server's.** A duty is asked for review only of someone who may review it
  (`dutyReviewAuthority`), never its Marine. A counseling takes no review request. A work case takes no free comment
  (`case_comment`). A case leaves "Verification required" for a working stage only with a reason, unless its holder
  moves it; the state PATCH and a recorded action, which carry no reason, refuse anyone else (409 `reason_required`).
- **A counseling's words before it was final stay with its two people.** A comment, request or answer said while it is
  a draft or in review is `private`, and migration 038 marked those already written: only its counselor and its Marine
  read it, after it is final too, and every action on it answers 404 to anyone else.
- **Requests, answers and assignment notes are kept as said.** Nobody edits or removes one, a moderator included. The
  database refuses a change to their words, kind, author or addressee except a retention schedule's redaction
  (`comments_requests_kept`), and an answer on another record than its request's (`comments_reply_same_record`). A
  comment cannot be edited while a legal hold covers its record type, its Marine, its author or the instance.
- **Rate limits.** 30 questions and review requests an hour per person (`workflowRequests`). The person picker has its
  own limit, 300 lookups in 15 minutes per person (`peopleLookups`), reads at most 50 candidates in SQL and offers 10.
- **A notice never carries anybody's words.** A notice about a record or work case stores the event and who did it, and
  no message; the record's name is read when the notice is read, after the access check, and is "A record its retention
  schedule anonymized" once it is. Help request, access request and credential approval notices no longer quote a
  subject, a reply, a reason or a note: they are read where they were written. Migration 038 cleared the words old
  notices quoted, the old help request, access and credential notices among them. The stated exceptions are notices about no record: a leader's team message, a MARADMIN's number and
  title, a Unit Instance's suspension reason and a withheld-feature reason, and operations notes.
- **Checked again when read.** `GET /api/me/notifications` checks each notice's record or case against its reader's
  access now (`readableEntity`) and hides one they can no longer open: deleted, moved out of reach, back in draft, or
  access lost. The unread count is counted the same way, and the person's export applies the same check. A notice that
  would only tell someone they lost access (a counseling taken back, claims released because they left) is not sent. A
  person marks only their own notices read.
- **Kept 180 days**, read or not, then removed by the `notifications_expire` job every six hours, except those of a
  person under a legal hold and those of a Unit Instance under an instance hold; a hold on every instance stops the
  sweep. A run that finds any due is recorded as a disposition run, and audited (`notifications_expired`) when it removes
  anything. A destroyed or anonymized record takes its notices with it; anonymizing also redacts every comment, request
  and answer on it and closes its open requests. What a person under a legal hold said stays until the hold is
  released and goes at the next run after that, as their files do; a record anonymized before migration 038 has its
  discussion redacted, its open requests closed and its notices removed at the next run of its schedule. Destroying a
  record would take its comments and files with it, so a schedule that destroys and the recycle-bin purge leave whole,
  and count as held, a record that carries a held person's comment or file, taken off again or not, until the release.
- **What a held person wrote about somebody else is kept whole.** A counseling they gave or amended, an award they
  recorded and a duty they recorded or reviewed are counted as held, and neither anonymized, destroyed nor purged until
  the release, no matter whose record it is (`heldWritingClause` in `server/services/holds.ts`). The record's files, and
  anything else said on it, stay with it.
- **A hold may name somebody who has left.** A Unit Instance holds one of its members, a former member, or whoever
  shared a record with it, since it keeps and disposes of those records after they leave. It is offered nobody else. A
  hold on a person counts for every Unit Instance's schedules, so it also keeps what they share where they serve now.
- **One Unit Instance.** A `BEFORE INSERT` trigger on `comments` (`comments_same_org_insert`) refuses an entry whose
  unit is in another Unit Instance than its record's. There is no update trigger, because a Marine's own comments
  travel with their record (ADR-0008); `instanceBoundaryViolations` counts live entries by anyone but the record's
  Marine across the boundary.
- **Audited without words.** `request_sent`, `request_closed` and `request_reopened` name the request by id; comment
  audits name the comment by id. A request is reopened only when what closed it is taken back: a deleted record or case
  restored, or a close undone by whoever made it within two minutes (`reopenRequests`, `takeBackClose`).

## Step-up on Unit Instance authority, and what the trail keeps (ADR-0040)

[ADR-0040](engineering/ADR/0040-security-fixes-for-later-features.md) closes the open register defects the later work
builds on.

- **A unit change on Unit Instance authority asks for step-up.** An `/api/org` change to a unit, its members, roles,
  responsibilities, invitations, join codes or a Marine's profile asks the person to confirm it is them when it rests
  on a Unit Instance role rather than the chain of command, as `/api/orgs` asks for every change. A Unit Leader in their
  own unit is not asked, unless the change ends a Unit Instance role, their own too (taking someone out of, or
  archiving, the last unit they serve in there), or moves the unit under a parent they do not lead. Full unit authority from a role placed below a Unit Instance role is not leading the unit. The app asks
  and retries as the consoles do.
- **A session that ends alone is in the trail once**, under the 12 characters of its id the sessions list shows:
  sign-out (`logout`), another session signed out from the list (`session_revoked`), the session limit
  (`session_evicted`) and expiry, idle or absolute, whichever came first (`session_expired`, written by the service). Sessions ended
  together, by signing out the others or by a password, role, membership or account change, are in the entry for
  that change.
- **Every case close is in the trail**, from its stage, its row or an action (`work_closed`, `work_reopened`). A restore
  from the bin names whose record it was.
- **Private entries stay out of every unit's access log.** What is done to a private entry is filed under its Unit
  Instance and no unit, decided as the entry is written, so the Unit Instance trail keeps it and no unit's leaders learn
  it exists: a record or case, and a workbook, import, contact, thread, report draft or saved report kept private. A
  counseling a leader writes keeps its unit. Each end of a move is filed as its own row was, under its own unit, and
  a shared end names a private one by its type alone; an edit into another Unit Instance is filed in the one it left
  as the entry was there. Entries written before keep the unit they had.
- **When a Marine last signed in** is given to them and to those who manage them, never to a leader who only reads
  their records.
- **Settings are whole numbers in range.** Every numeric setting is digits only and within its bounds, on every
  profile; the start names one that is not.

## Limits, paging and load (ADR-0032)

[ADR-0032](engineering/ADR/0032-performance-accessibility-responsive.md) bounds the reads that grow with a command.

- **Decide, then cut.** A limited list decides which rows its reader may see before it limits (Report Studio's sources
  by `readableClause` and the Unit Instance in SQL; the directory and supervisor search in keyset batches; the duty list,
  the record lists and the correspondence list before their cursors), and still checks each row it returns. A record
  list page is audited as the rows on it, not the list behind them (ADR-0058). A list or file that stops at a bound says so (`more`,
  `next_cursor`, `total`, `audit_trail_cut`, `X-Vantage-Rows`); nothing is dropped without a word.
- **Same scope, fewer reads.** `scopesFor` builds many people's scopes with the builder `scopeFor` uses, from five
  statements; a parity test holds the two equal. The dashboard, overview and report center read only units the reader
  may read, as `/metrics` does, so a position-0 role at a parent no longer reaches child units there.
- **Load.** Only a few PDF and file renders run at once (429 `exports_busy`); `/metrics` refuses a span over 240 months
  or a malformed date; an audit export over its limit is refused after a count, before any row is read. The chain status
  on a trail's first page may be up to 60 s old; the integrity checks Vantage Administrators and Unit Managers run
  themselves are always fresh.

## Logs

Every log Vantage keeps, where it goes and who reads it. Nothing else is written.

| Log | What it holds | Format and place | Who reads it | How long |
|---|---|---|---|---|
| Audit trail (`audit_log`) | Every action in `shared/auditCatalog.ts`: when (UTC), who, from which address, what, about whom, in which unit and Unit Instance, and the category | Database table; HMAC chain; append-only | `platform.audit` (all); a Unit Instance's `org.audit` (its own entries); a person, what others did about them | No schedule: kept (INFRASTRUCTURE_QUESTIONS I-32) |
| Audit copy off the host | The same records, each with its hash, as committed, anchors included | One JSON line on standard output (`VANTAGE_AUDIT_STDOUT`) and/or RFC 5424 syslog over UDP, TCP or TLS (`VANTAGE_AUDIT_SYSLOG`) | Whoever runs the collector | The collector's (I-08, I-30) |
| Case histories (`work_events`) | Each step of a work item | Database table; append-only; HMAC chain per case, anchored daily in the audit trail | Whoever may read the case | With the case |
| Process output | Start-up, scheduled jobs' results, unhandled request errors (never a request body, password or token) | Standard output and standard error | The host's operators | The host's |
| Product events (`product_events`) | A closed catalogue of events with scalar properties only, no free text | Database table | `platform.usage`, as counts | 400 days, then pruned daily |
| Email delivery (`email_log`) | Kind, recipient, subject, status, error, Unit Instance | Database table | Vantage support (all), `platform.email` (recent recipients), a unit support queue (status and time of the account's own mail) | No schedule |
| Operations records | Releases, migrations, backups, job runs | Database (`meta`, `backup_history`); job runs in memory | `platform.view` | Kept; job runs until restart |

## The Unit Instance boundary (ADR-0008)

Permissions are held per unit, so a person who serves in one Unit Instance only ever stands in its units. Someone attached to two commands holds real authority in each, and may work in each; what no authority allows is carrying one instance's data, or a reference to it, into the other. Where an operation names two units, or a unit and a row from another unit, the server checks that both are in one Unit Instance (`sameInstance` and `assertSameInstance` in `server/authz/scope.ts`, refusals with the code `cross_instance`):

- **People.** A Marine is never moved between teams in different Unit Instances, nor enrolled directly into one on the strength of being led in another: they join it by invitation or join code. A primary unit held in one instance is not taken, moved or reassigned by enrollment or departure in another.
- **Records.** A record manager or counselor may correct and re-place another Marine's record inside its own instance, never into another, and only its Marine takes it out of every unit. A Marine may re-place their own record among the units they belong to, because the record is theirs, unless it carries someone else's comments, attachments or filed work from another instance; comments and files are judged by the unit they were added in, and re-importing an entry by its id is the same move. A record with a question or review request still open with someone other than its Marine does not move to another instance until it is answered or withdrawn (ADR-0031). Both instances' audit trails record the move.
- **References by id.** A project filed against an entry, a task or a queue item; a contact on a thread; a thread linked to work; an uploaded sheet imported into a unit; a record cited by a report revision. Each is checked for the instance it belongs to, not only for whether the caller can read it, from both ends: the row pointed at cannot move out from under the row that points. A thread shows only the links its reader could open.
- **Reports and exports.** A unit id from another instance is refused rather than answered with the caller's own figures, and a report about another Marine cites one instance's records. A unit export, a CSV, a report, and the metrics and dashboards for a unit carry one instance's rows; a view with no unit is the caller's own and counts what they can read in each instance they serve in.
- **Identity.** An organization cannot link or change the EDIPI, which is the CAC sign-in key, of an account that serves in another instance or runs the service, and a changed EDIPI ends the account's sessions. The roster feed never renames or deactivates an account that runs the service and sits in none of the organization's units, and never deactivates any account that runs the service.
- **Archives.** An instance archive restores as its instance was kept: links it brings across instances are kept and counted into `meta.instance_boundary_violations` and the import's audit entry, as migration 016 does for a live database, and the boundary holds for every change after.
- **The database keeps the boundary too.** Migration 016 adds triggers that refuse a change to a unit's organization and refuse cross-instance project links, thread contacts and thread links in the engine itself, from both ends. An engine refusal is answered as a 403 `cross_instance` and written to the audit trail. They are a second line: authorization is decided in the server. PostgreSQL row-level security is the equivalent for the PostgreSQL target and is written when that adapter lands ([ADR-0003](engineering/ADR/0003-postgresql-migration-path.md)); SQLite has no RLS, so triggers are what this engine offers.
- `tests/server/unitIsolation.test.ts` proves it from the outside: two Unit Instances, a Marine in each, and a leader with authority in both.

## One identity, many memberships (ADR-0009)

An account is the person for a whole career; Unit Instances hold memberships to it, never copies of it. What changes the identity itself is governed once (`server/services/identity.ts`):

- **Transfers keep the account.** An email invitation is accepted into the account signed in (`POST /api/auth/invite/claim`), only by the account holding the invited address, once, after a recent confirmation, and never as an administrator's own way into a role that reads records. Creating a second account for an address that has one is refused (`account_exists`). Inviting such an address is allowed.
- **Membership history** (`unit_membership_periods`) is written by database triggers on every membership change, with the reason and the actor added by the server. The person reads all of theirs; a leader reads the part in units of their own instance they can open, and a Unit Instance's managers the part inside it.
- **The EDIPI.** `users.edipi_verified_at` records when the person's card (sign-in or step-up), roster provisioning or the organization's identity provider proved the EDIPI the account carries. A proven EDIPI is changed only by Vantage support (`POST /api/platform/accounts/:userId/edipi`, with a reason), never by a Unit Instance, its administrators' own accounts included. An unproven one can still be corrected by the person's own Unit Instance. Every change is audited, ends the account's sessions, and tells the person. The first link of an EDIPI that was never proven remains trusted to the person's own Unit Instance; closing that fully needs an outside source to vouch for the pairing (INFRASTRUCTURE_QUESTIONS I-25).
- **The EDIPI a person types for their forms** (`users.form_edipi`, ADR-0033) is a separate column, never unique and never read by any sign-in path, so typing a number links no card to any account. Only its own person sets it (`PUT /api/me/edipi`); nobody else can, and an account that already carries an EDIPI is refused. It prints only on the counseling worksheets of its own person's counselings, only for the Marine and the counselor, masked on screen and whole only on the print page and in the PDF. `GET /api/me` sends no EDIPI, only where it comes from and its last four digits. The audit trail records that it changed or printed, never the number.
- **Shared accounts.** For an account that serves in another Unit Instance or runs the service, a single instance cannot change its EDIPI or unlock it. Only the instance holding its primary unit edits its profile, by hand or through its personnel feed. Any instance may sign it out everywhere; the person is notified and each other instance gets a `shared_account_notice` in its own audit trail.
- **Card-only and provider-only deployments** (`CAC_EXCLUSIVE`, `VANTAGE_OIDC_EXCLUSIVE`) refuse every password path: sign-in, registration, the reset request and the reset, account creation from an invitation, and the emailed sign-in details. They refuse passkeys too: none signs in and none can be added. Under `VANTAGE_OIDC_EXCLUSIVE` a password confirms nothing either; confirming a sensitive change sends the person to the provider with `max_age=0`, and the window opens only when the return says it authenticated them just now.
- **Test sign-in.** The test suite's bearer tokens (`VANTAGE_TEST=1`) need `NODE_ENV=test` as well and are refused in production. The MCEN profile refuses to start without `NODE_ENV=production`. The Vantage Administrator console's deployment posture lists the sign-in methods in force and warns when test tokens are on.
- `tests/server/identityMembership.test.ts` proves it.

## Integrity

- The audit log is an HMAC hash chain under a chain key kept in the database and sealed with `VANTAGE_SECRET`; the head is stored separately and verified in the Vantage Administrator console. Each entry carries its organization (sealed into the hash when set), so an organization reads its own trail and the platform reads its own. Case histories are chained the same way, and a history whose seals were removed reads as broken.
- Both chains detect an entry changed, added or taken out from between others by somebody who has the database but not the secret. A chain alone cannot tell that its newest entries, or all of them, are gone: the lineage kept beside the database shows that, on the audit trail's pages in the Vantage Administrator console, in the health report and at the next start (ADR-0014), and so does an anchor kept off the host. Against somebody who holds the whole server, the evidence is a copy they do not control: `VANTAGE_AUDIT_SYSLOG` sends every audit record, with its hash, to a syslog collector as it is committed (see `docs/operations.md`).
- The audit log is append-only in the database as well (ADR-0013): triggers refuse changing or removing an entry, and the chain's head is anchored daily into the copy that leaves the host, where it can be checked against the chain from the Vantage Administrator console.
- `VANTAGE_SECRET` can be changed: set the old one as `VANTAGE_SECRET_PREVIOUS` for one start and every stored secret is re-sealed.
- Records carry a `version`; concurrent edits are rejected with the current copy (409) and the client offers reload or overwrite.
- CSV import screens exact and near duplicates; the database enforces a per-user fingerprint.

## Transport and browser

- The Unit Manager console and the Vantage Administrator console can each have a host of their own (`VANTAGE_CONSOLE_URL`, `VANTAGE_ADMIN_URL`). On the console's host only people who hold an organization role can sign in, and on the Vantage Administrator console's only Vantage staff; each session cookie is its own host's, and each API answers on its own host alone, so a session stolen from the app can never reach either.
- HTTPS only in production (every configured address must be `https://`), HSTS with preload, a strict CSP with hashed inline bootstrap and `connect-src` limited to this server (GenAI.mil takes no calls from a page; only the server reaches it), `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy: no-referrer`.
- CSRF: a change made with a session must carry `x-vantage-client`, and so must starting a demonstration and sending a support request; cookies are `SameSite=Lax`. The sign-in routes have no session yet and do not ask for the header. They take a password or a code from a JSON body only, which a page on another site cannot send without a CORS grant this server never gives.
- Rate limits per IP and per account on sign-in, registration, reset, MFA, and mutations. Behind Cloudflare, set `VANTAGE_CLIENT_IP=cloudflare`: the visitor's address is then taken from `CF-Connecting-IP`, but only when the request's peer is inside Cloudflare's published ranges, so each visitor has their own limit instead of sharing one with everyone on the same edge, and a request that reaches the origin another way cannot choose its address.
- A name with no account "locks" as a real one does (same counts, from one address and from all of them together, same answer and same duration), so the lockout does not say which usernames exist. Two differences remain. A real account's own count is in the database and a made-up name's is in memory, so a restart starts the made-up name's again, and so does clearing the table that holds them when it reaches 20,000 entries. And a real account's count also moves with its owner: a sign-in they complete clears it, and a step-up they get wrong adds to it. A password reset link clears a lock, since it proves the mailbox.
- Password policy, the workbook reader and the email sanitizer run in linear time: each once had a pattern that a few hundred crafted bytes could make take seconds on the server's single thread. The current-password check on the change-password form shares the sign-in limit. Reset emails are capped at three an hour per account, and mail sent on a user's request (address confirmation, digests, invitations) at ten per 15 minutes.
- Links a user saves as evidence must be `http`, `https` or `mailto`, checked the way a browser reads a scheme (ignoring control characters and whitespace). MARADMIN links are kept only when they are `https`.
- Attachments are size-limited, counted per record, hashed and stored in the database. A file's type must be one the service allows (PDF, PNG, JPEG, plain text, CSV), its filename extension must be that type's, and its content must prove it: a signature for PDF, PNG and JPEG, valid UTF-8 with no control characters (C0 or C1, other than tab, line break and page break) for text and CSV. The type a browser states is a claim; where it states none, or a spreadsheet program's type for a `.csv`, the type is read from the filename and proven the same way. A filename is kept without control, zero-width or direction-override characters and keeps its extension when shortened. A download is served with `Content-Disposition: attachment`, `nosniff` and `Content-Security-Policy: sandbox; default-src 'none'` ([ADR-0025](engineering/ADR/0025-training-evidence.md)).
- Anonymizing a record under a retention schedule deletes its files, which name the person in their names and on their face.
  A run also deletes files still on records an earlier run anonymized, whatever their clock says (anonymizing a task
  or a project restarts it); the preview counts them, and the run's history and its `disposition_run` audit entry state
  the count. A legal hold keeps them as it keeps the records, and also keeps the files a held person added to anyone's
  record and the files of an entry whose history a hold keeps, until it is released.
- Every upload (evidence attachments, imported workbooks, saved `.eml` messages) is scanned when a scanner is configured: clamd over its socket (`VANTAGE_CLAMD=tcp://host:3310` or a unix socket path) or the `clamdscan` command (`VANTAGE_SCANNER_COMMAND`). A rejected attachment, record import or saved message is never stored, and its audit entry (`upload_rejected`) says what the scanner found, never the file's name; a file inside an import's archive is told apart by its position and the import's id. A rejected workbook is kept only as a refused entry in work intake, under its cleaned name with its hash and what the scanner found, and is never opened: its bytes are discarded when it is rejected, so they are in no backup and no service archive, and any kept before this are released by the daily source sweep. The entry leaves the source list at the retention age. A filename sent in a header (work intake, a personal import, a course catalog) is cleaned as an attachment's is before it is stored, listed or written to the audit trail, so control characters, C1 included, never reach them. Where a saved message may go is settled from its request before the file is read or scanned (the conversation named must be one the sender may add to, or the unit and visibility given somewhere they may place one), so a caller who may place nothing costs neither a body up to the size limit nor a scan. A saved message is filed, and a file attached, only if the sender's session still stands when the scan ends, by their memberships and roles as they are then. `VANTAGE_SCAN_REQUIRED=true` refuses a file that could not be scanned instead of keeping it marked "not scanned". Each file keeps what the scan said (`scan_status`: `clean`, `skipped` for a file kept without a verdict, `unrecorded` for one kept before verdicts were), and the file lists mark a file that is not `clean`.
- A workbook is charged against its size limit by what it really expands to, not by the sizes it declares.
- A person's import of their own records (ADR-0019) takes up to `VANTAGE_RECORD_IMPORT_MAX_BYTES` (50 MB), 5,000 spreadsheet rows or 20,000 records of a Vantage file, scans the file and each file inside a Vantage ZIP on its own, holds one file per person for at most `VANTAGE_RECORD_IMPORT_STAGED_HOURS` (24), and refuses infrastructure backups and other Vantage files by their format. It writes only the importer's account: ids in a file never name a record here, and a record the importer may not place in a unit comes in private. Its undo puts a record back only where an edit could place it now, so nothing others added to it in another Unit Instance since is carried back across.

## AI

- Only through GenAI.mil, with the key server-side. Each workflow sends a bounded payload of the caller's own data (or exact-unit aggregates for command briefs); inputs are labeled untrusted in the system prompt.
- Only on the gateway's standard lane (`shared/aiModels.ts`). Its assist lane discards the system message, and with it every drafting rule, so a model on it is refused when the list is saved and never drafted with. Each answer is asked for in a strict JSON schema.
- Per-user daily token limits and an instance budget. A key lock from the gateway pauses AI and notifies owners.
- Nothing is written from an AI result without the user pressing save.
- The case brief is given the rule diagnosis (ADR-0022) and told to keep each statement's label and source and to call anything it adds inference. The diagnosis itself never uses AI.

## Correspondence and mailboxes

- Message HTML is sanitized server-side from an allowlist before storage; scripts, handlers, and non-`http(s)`/`mailto`/`tel` links never survive. Every attribute the sanitizer writes is re-quoted with its quotes escaped, so a value cannot close its attribute and add another.
- Remote images are stripped rather than proxied. A tracking pixel would otherwise report when a Marine opened their mail, and from which network.
- Mailbox connectors are read-only (`offline_access`, `User.Read`, `Mail.Read`) and name their national cloud explicitly. Delta sync keys on the provider's message ids, and a message deleted upstream never deletes the local record of the work.
- A contact is read by one rule and changed by another (ADR-0035). Read: it is not removed, and it is the reader's own or shared with a unit they are a member of. Change: the reader may read it, and it is their own or shared with a unit where they manage records. A private contact is its owner's alone, and only its owner makes a shared one private. A thread does not lend its readers its contact: one they may not read shows only that the thread has a contact. Edits are checked against the version the editor read, and every create and change is audited by the kind of change, never the contact's words.
- Mailbox sign-in is off unless the deployment sets `VANTAGE_M365_CLIENT_ID` and `VANTAGE_M365_CLIENT_SECRET`; without them the page says so and offers `.eml` files instead. Where it is set, the person signs in at Microsoft with PKCE and a single-use state kept as a hash, and only they can finish the sign-in they started. A grant broader than reading mail connects nothing, and neither does another account than the one a connection is named for, where its name is an email address. The access and refresh tokens are stored encrypted with `VANTAGE_SECRET` and destroyed when the mailbox is disconnected (`server/services/connectors.ts`).
- A mailbox is synced when its owner asks, never on a schedule. The authorization plan is shown before anything is authorized, and an unauthorized sync says so rather than reporting an empty mailbox.

## Outbound email

- In direct mode Vantage signs every message with DKIM. The private key is generated on the server, stored in `meta` encrypted with `VANTAGE_SECRET` (AES-256-GCM), and never leaves the instance; only the public key is shown, for DNS.
- Mail a receiver asks to retry is queued in `email_queue` encrypted with the same secret, and deleted once delivered or given up: 30 minutes for a reset link, an hour for an address confirmation, three days for sign-in details, two days at most otherwise.
- Delivery uses opportunistic STARTTLS, as mail servers do between themselves; a receiver that offers no TLS still gets the message in the clear, which is the norm for server-to-server mail.
- On MCEN, mail goes to the enterprise relay only over TLS 1.2 or later, to a certificate that checks: `smtps://`, or `smtp://` that must start TLS. An `SMTP_URL` that is not one of those, or that sets its own TLS terms in its query, stops the start (ADR-0040).
- `VANTAGE_EMAIL_ALLOWED_DOMAINS` limits who mail goes to, and is required on MCEN when mail goes through the relay. The mailer checks every message, and every queued one again at retry, before a provider sees it. A message goes to one plain address only: a list, a display name, a quoted part, a header break, or a domain that is not exactly as written (a path, a query, an invisible character) is refused whatever the list. A refusal is logged (`refused`) and audited (`email_refused`) with the domain, not the address, in the trail of the Unit Instance it was sent for, or the platform's for an account's own mail. Address fields read an address by the same function (`shared/emailAddress.ts`), so what is stored is what the mailer sends to, and the provider is given the domain in its ASCII form; an older stored address that is not one is refused at every send. A provider's own error stays in the mail log: the Marine asking for the digest or an address change, the leader inviting or sending sign-in details, and the Unit Instance's trail get a line that gives away no host or address. The Vantage Administrator console's test alone shows the provider's answer. A route that would issue a link checks first, so no reset, address-change or sign-in link is made for an address mail cannot reach (ADR-0048).
- No message loads anything when it opens: no image, stylesheet or font, the deployment's included, so opening one tells nobody it was read.
- Direct delivery resolves each mail host itself and never connects to a private, loopback, link-local or reserved address, so a recipient domain cannot point delivery into the host's own network. It connects to the address it checked. `VANTAGE_EMAIL_ALLOW_PRIVATE=true` is for a network whose mail hosts really are private.
- The Vantage Administrator console's email checks are for staff with the email permission, behind step-up confirmation, and each run is audited (`email_setup_checked`).
- Team messages need `MANAGE_MEMBERS` in the unit, go to each member separately so no address is shared, set Reply-To to the sender, are limited to five an hour per sender, and are audited (`team_message`). Subjects are flattened to one line, so typed text cannot add mail headers.

## Team messages and their files (ADR-0049)

- Every team message is kept in Vantage with the Marines it went to, as it was sent: the database refuses an update to a
  message or a file. Its page, `/team/messages/:id`, is answered on the application's host only, under `/api/team-messages`,
  never on the Unit Manager console's host. It opens for the sender and the Marines it went to while each is a member of
  the message's Unit Instance; signed out is 401, and everyone else, a Marine who joined after it was sent or has left,
  and an id that is no message all get the same 404. A file downloads with `Content-Disposition: attachment`, `nosniff`
  and `Content-Security-Policy: sandbox; default-src 'none'`, as a record's file does.
- The send is settled before its body is read: the unit, `MANAGE_MEMBERS` there, step-up confirmation and the hourly count.
  The body is then read by a parser of its own, sized for at most five files within `VANTAGE_ATTACHMENT_MAX_BYTES`
  together, as base64 that must decode exactly. Each file passes the checks of a record's file (type, extension,
  signature, UTF-8 text), and the same file twice is refused.
- **Files go by email only when every check passes, before anything is kept, notified or sent**: each file scanned and
  found clean now (no scanner, a scanner error or a timeout refuses, whatever `VANTAGE_SCAN_REQUIRED` says); an allow-list
  set and every recipient's address inside it; the SMTP relay, never direct delivery or Resend; a connection to it proven
  first, TLS 1.2 or later to a certificate that checks, on every profile, by opening it and closing it without sending;
  and the sender's confirmation that the files cannot be withdrawn. That connection reads no file path or URL a message
  part might name. After the scans and the connection, the session, authority, unit, feature flag and recipient list are
  read again and the allow-list checked again. Files withheld from the Unit Instance, or attachments off, refuse the files.
- A refusal answers with its reason and is audited (`team_message_refused`) with the code, why and how many files, never
  a file's name. Nothing is kept, notified or emailed, and the hourly count is not used: it is taken only once every check
  passes, and asked again then.
- A sent message's trail is written in the transaction that keeps it, before the first email: `team_message_file` for each
  file (name, size, type, SHA-256 and the scanner's verdict) and `team_message_recipient` for each Marine (the Marine as
  subject; the address's domain, never the address), then `team_message` with the delivery counts. **The file's name in
  the trail departs from ADR-0025 §5**: a file that leaves Vantage by email cannot be called back, so what went and to whom
  must be answerable after the message is removed.
- Messages, their files and recipient lists are kept 180 days, then removed by the `team_messages_expire` job every six
  hours, unless a legal hold keeps them: one on the Unit Instance or on every instance, a `team_messages` record-type
  hold there or everywhere, or one on the sender or any Marine it went to. A run is a disposition run, audited
  (`team_messages_expired`) when it removes anything. The trail entries stay.

## A Marine's Analysis, one's own activity and one person's trail (ADR-0050)

- **Another Marine's figures stay inside one Unit Instance.** The Analysis, the report, the delta, the CSV, both PDFs,
  `/api/metrics` and its contributors, and the Report library read, about another Marine, what they shared with every
  unit of the anchor unit's Unit Instance where the reader opens their records (`subjectUnits`), and nothing from another
  instance or a private entry. A unit asked for in an instance where the reader opens them nowhere is 403
  `cross_instance`. Each unit read keeps the read in its access log: `build_report` and the library's `view_report`,
  `print_report` and `export_report` once for each unit read, `view_member` once for each unit the member page lists,
  and `list_records` for each Marine and unit whose records `/api/metrics/contributors` returns, for a unit's figure as
  for one Marine's; a goal's contributors write it too. The figures of `/api/metrics` stay unaudited, as before.
- **No composite score about another Marine.** Their average entry strength is left out of the Analysis, its PDF and
  its summary. Each entry's own score stays.
- **Your activity reads only the session's own person** (`GET /api/me/activity`): the entries they wrote and those on
  their account nobody did, through `idx_audit_actor` and `idx_audit_subject`. No parameter names anyone else. A row
  carries no address, user agent, unit or Unit Instance field, entity id, seal or id of anyone; EDIPIs are masked and
  ids in the words blanked. An entry's words may still name a unit, an instance or a username, as the personal export
  does. Not audited, as Who has looked at your record is not. That list (`GET /api/me/audit`) now masks
  EDIPIs too.
- **A person filter only narrows a trail** (`person`, on the Unit Instance trail, the platform trail, their exports and
  a unit's access log). It is read inside the trail's own scope, so it adds no row a reader could not page to; an
  unknown id, one from another Unit Instance and one that never acted there get the same empty page, chain count
  included. The chain count and action list stay the trail's. A person read walks that person's entries in the
  service's index, so its time is not hidden. An export names the filter by user id, never a name or a
  username. The unit access log keeps `unit_id = ?` on both branches, so entries filed under no unit stay out, and
  decides `VIEW_AUDIT` before anything is read.
- **A unit's access log is the trail's own read, narrowed to the unit** (ADR-0081). `GET /api/org/units/:unitId/audit`
  reads through `auditRows` with the Unit Instance trail's search, action, category, date and person filters, and the
  page draws it with the same component as the Unit Manager console. Its readers hold `VIEW_AUDIT` in the unit, which
  no Unit Instance role confers, and they are told less than an auditor: the trail carries no address and a search never
  matches one, not even exactly (`hideAddresses`); a username Vantage made from a card is never returned or matched
  (`hideCacUsernames`); there is no chain count and no file. The "Vantage staff" mark shows there as in the console, so
  a leader sees when support acted in the unit.

## A Marine's statistics (ADR-0051)

- **Whom they are about is decided first.** `GET /api/statistics` and the Report library's Statistics report read
  oneself, or another Marine through `subjectUnits` only: 403 `forbidden` for a reader outside the Marine's chain, a
  Unit Instance role or Vantage staff, 403 `cross_instance` for a unit of another instance, before anything is read
  and with nothing logged as read.
- **What is read about another Marine** is what they shared with the units of one Unit Instance where the reader opens
  them: never a private record, never another instance. The figures are the Analysis and the Duty report for the same
  range and units. No ranking, no comparison with anyone, no composite score.
- **The activity summary is counts only**: records the Marine added, in the range, from what the reader may read. No
  list of records, no audit entry, no page opened and no time spent. The last sign-in goes only to a reader who
  manages the Marine (ADR-0040 §10).
- **Each unit read keeps the read**: `view_statistics` once for each unit read about another Marine (the Marine as
  subject, so it is in their Who has looked at your record), and the Report library's `view_report`, `print_report`
  and `export_report` in each unit read. CSV, XLSX and JSON need `EXPORT_DATA` in every unit read; the PDF does not.
- **The Privacy Act statement** is the deployment's own text (`VANTAGE_PRIVACY_ACT_STATEMENT`): plain text, at most
  4,000 characters. A control character (C0 or C1), anything a browser reads as the start of markup (`<` and a letter,
  `/`, `!` or `?`; an e-mail address or a web link in angle brackets is text) or a character the PDF cannot print as
  itself is refused at start, naming what and where, so the statement reads the same on the screen and in every file.
  A letter that joins two, as copied out of a PDF, is taken as both. Every place it is shown also treats it as text.
  Vantage supplies none.

## Console homes (ADR-0052)

- **Counts and dates only.** The homes' reads (`server/services/consoleHome.ts`) name only tables of people, sessions,
  roles, file sizes, feed and disposition runs, access requests, credential approvals and support tickets, and no
  column anyone writes in (a test reads every query to hold this). Files are counted by the sizes recorded beside them,
  never by their bytes or names. A personnel feed load shows to staff by when it ran, never by the label its Unit
  Manager typed for it.
- **Who reads them.** `GET /api/platform/home` needs `platform.view`; `GET /api/orgs/:orgId/home` needs a Unit Instance
  role there (404 otherwise, as every console route). "Waiting on you" is built on the server from the reader's own
  permissions; a credential change waits only on staff who may answer it, never on its requester or its subject, and a
  Vantage access request waits only on the Lead Unit Managers who may answer it, never on the one who asked or once it
  has lapsed.
- **Refreshing never weakens step-up.** A refresh is a background read (`x-vantage-background: 1`): the server still
  asks for step-up, and the read leaves the session's last use alone, so a home left open neither keeps an idle session
  alive nor opens the step-up prompt by itself. Refused, the home pauses; Resume is the person's read and asks.
- **The layout is the person's.** `adminHome` and `consoleHome` hold tile ids only, bounded in number and length and
  limited to letters, digits and `:._-`.

## Settings, limits and announcements (ADR-0053)

- **Every change is kept whole.** `setting_changes` holds each setting's value before and after, who changed it, when,
  and who approved it where a second person had to, beside the audit entry and never instead of it. A trigger refuses
  any update. The service's history needs `platform.view`; a Unit Instance's needs a role there (404 otherwise), and
  Vantage staff never read it.
- **Limits only go down.** An operational limit is held between a floor and the deployment's value; a value above the
  deployment's is refused, and a deployment that later allows less wins at once. Lockout minutes, password iterations,
  the database cap, retention and every key, port and path stay deployment values.
- **Security controls take two people.** Idle sign-out (for everyone and for staff), the longest session, the step-up
  window, sessions per person, failed sign-ins before a lock and the two request rate limits change only with a second
  holder of `platform.settings`'s approval of exactly that value: never the one who asked, carried out once by the one who
  asked within 24 hours, used up in the transaction that saves it. The ceiling is checked again then. Lowering a session
  limit shortens open sessions at once. Approvers are told without the reason. On the Limits page only holders of
  `platform.settings` read it; it is kept in the audit trail, as a credential change's reason is.
- **A draft is not in force** (ADR-0075). `setting_drafts` holds a value saved as a draft until it is published or
  discarded. It is checked as a typed value is when it is made and again when it is published, where every draft goes
  in force together or none does; one whose setting changed since is refused. Each setting keeps its registry
  permission to draft, publish or discard it, and a security control is never drafted, so a draft never stands in for a
  second Vantage Administrator's approval.
- **A demonstration holds nothing real** (ADR-0076). A demonstration instance is a Unit Instance, walled off from every
  other as each is, holding the invented people, work and records it was made with; its invented people cannot sign in.
  Only a holder of `platform.orgs` adds people to it, and only to a live demonstration: an ordinary account each, made
  with a temporary password shown once and changed at first sign-in, with a role in the demonstration that ends on its
  date. That role skips the wait for an account its granter made to sign in as its own, because everything it reads is
  invented. A fresh copy archives the old instance; nothing is deleted from a trail, and no password is in one.
- **Announcements carry no record.** A message, a start and an end. A Unit Instance's goes only to its members and the
  holders of a role there, never to the sign-in page or another Unit Instance. The read that shows them is a background
  read, so a page left open never keeps an idle session alive, and it stays open during maintenance.
- **The standing messages are plain text** (ADR-0077). The sign-in message and each Unit Instance's welcome message are
  shown as text, never as markup, with no control characters; the server tidies and bounds them as the consoles do. A
  welcome message is the Unit Instance's own: its members and its console read it, never Vantage staff with the Unit
  Instance's settings, and the trail names its change, not its words.
- **Branding is bounded** (ADR-0078). A palette from the twelve checked for contrast, a density, a text size and a mark;
  never CSS, a font, markup or script. A mark is a PNG of at most 256 KB, 32 to 1,024 pixels a side and no wider than
  four times its height, judged by its own structure (signature, header and end), never by its name or stated type,
  and scanned as any upload is; the uploader's authority is checked again after the scan. It is served only as
  `image/png`, with `nosniff`, a sandboxing policy and a private cache. The service's mark is public, for the sign-in
  page; a Unit Instance's is read only by its members, the holders of a role in it and Vantage staff, who see its name.
  A person's own choices always come before their Unit Instance's and the service's.
- **A module switch is not access control** (ADR-0079). Turning a module off takes it out of the menu, search, the
  shortcuts, Help, the tutorials and Today, and its pages say it is not offered. The server answers its reads and writes
  as before, for whoever its permissions allow, and nothing is deleted. A feature that must be refused for a Unit
  Instance is withheld by a Vantage Administrator (ADR-0014), which the server enforces.
- **Maintenance planned ahead** shows everyone its message, never its reason. It closes the service at its start and
  opens it at its planned end, each in the trail as the service; maintenance a person started still ends only by hand.

## Jobs, trends, feeds and the Database page (ADR-0054)

- **Starting a job is a maintenance act.** Run now takes `platform.maintenance`, step-up and an audit entry
  (`job_run`), and runs the job through the same guard as its schedule, once, never beside a run already going. A job
  that removes something kept, the digest and the demo purge run only on their schedules, so no button disposes of a
  record or mails everyone. Upkeep by hand never runs during maintenance.
- **A saved run carries no record.** A sentence of counts, a time and how long it took. Who started a run by hand is
  named only to holders of `platform.data` or `platform.audit`; for others a failure's words name a path on the host by
  its file name. Saved runs are not in the service archive.
- **Counts, never words.** The daily counts are numbers per day: who signed in is a count of people, the trail a count
  of entries. A Unit Instance's trend is read by its own roles (404 to anyone else) and by Vantage staff, never by
  another Unit Instance.
- **Feeds carry no EDIPI.** A feed is a trail's newest entries for those who already read that trail: no address, no
  account or entity id, no seal, a card's username never shown, and an EDIPI in a name or the words masked to its last
  four digits. A home offers the feed only to those who hold the permission, so it never makes a refused read.
- **The Database page restores nothing.** It reads; it has no restore, import or download and takes no SQL. Its tasks
  are the fixed list, each through its own audited route.

## Product analytics

- The event catalog is closed. A client can only send names and properties declared in `server/services/telemetry.ts`; anything else is dropped with a reason.
- No property can hold free text. Values are numbers, booleans, or one of a fixed set of words, so passwords, keystrokes, cancelled drafts, email bodies, and workbook cells have nowhere to go.
- The actor is taken from the session, never from the request body, and a client cannot raise an event the server is responsible for.
- No Unit Instance role grants privilege over privacy here: the console reports counts and distributions only, and withholds any breakdown fewer than three people produced.
- Events are retained for a bounded window and can be pruned from the console.

## Threats considered

| Threat | Mitigation |
| --- | --- |
| Credential stuffing | Rate limits, a lockout after three failures kept in the database, long passwords, passkeys, TOTP |
| Replaying an observed authenticator code | Each code accepted once per account |
| Pulling a Marine into your own unit to read them | Direct enrollment only for Marines already led; everyone else by invitation |
| Escalating through a lower role | Grants limited to permissions the granter holds |
| A Unit Manager handing themselves reach into records | `guardSelfReach` refuses it at every door, for Lead Unit Managers too, before anything is written; another person grants it, on the record (ADR-0010) |
| A Vantage Administrator making themselves a Unit Manager | Never named Lead Unit Manager by themselves, in any form or manifest; `platform.orgs` does not found a Unit Instance in the app (ADR-0010) |
| A Unit Manager who has left keeping authority | A Unit Instance role confers nothing once its holder belongs to no unit of the instance, and ends when they leave (ADR-0010) |
| Flooding an inbox with reset or confirmation mail | Per-account caps on every email a user can trigger |
| Sidestepping the demo's closed routes | Paths compared case-insensitively, without trailing slashes |
| Session theft | Digest storage, short idle timeout, revocation on sensitive changes, device list |
| Insider read of private records | Not reachable through the API; audit of every shared read |
| Tampering with the audit trail | Append-only triggers; HMAC chain verified in both consoles; a copy of every record sent off the host, with a daily anchor of the chain's head checked against it (ADR-0013) |
| Vantage support taking over an account that holds authority | A second staff member approves first, the approval used once in the change's transaction; both trails name the approver; authority given up in the last 30 days still counts; giving authority after a reset is audited and told to the Lead Unit Managers (ADR-0013, decided 2026-10-11) |
| A Unit Manager granting a second identity what they may not grant themselves | "Until proven": no record-reading role, Unit Instance role or leadership from whoever opened the account until it signs in as its own, through the unit's default role and a move as well (ADR-0013) |
| Flooding the audit trail with refused requests | One `access_denied` per person, method, route and code in ten minutes; made-up addresses under a console's guard count as one; the console read and mutation limits (ADR-0013) |
| Rolling the database back to erase what was done | `node scripts/restore.ts` only, by a named Lead Vantage Administrator with a reason, audited in every Unit Instance at the next start, with the changes it undid listed; a database replaced by hand is detected from its lineage and audited (ADR-0014) |
| A lossy upgrade passing unnoticed | Every table counted, and each Unit Instance's rows, before and after each migrating start; losses audited and told to the Lead Unit Managers until reviewed (ADR-0014) |
| A backup taken in through a data import, or a data export passed off as a backup | Each data import refuses a database file and the service archive; the archive import refuses a data export (ADR-0014) |
| A leader who has left a unit still leading it | Leadership counts only while the leader is a member, and ends when the membership does (ADR-0013) |
| A Marine marking their own recommended award approved | An award keeps who recorded it; a recommendation is its recorder's, while it is shared with its unit and they hold `COUNSEL` there, and the chain's, never its subject's to edit, delete or move (ADR-0015) |
| A guess from wording misfiling someone's record | Nothing moves without its owner; the classifier only suggests; a move keeps the whole row and can be undone (ADR-0015) |
| Moving an entry out of a financial case's history or a legal hold | Refused as `drawn_from_work` or `legal_hold` (ADR-0015) |
| Reading what an entry said before it was moved | A reader sees that it moved; the earlier row and the reason are its owner's only (ADR-0015) |
| Quietly reading a console's data in bulk | A per-person limit on console reads; every bulk export audited |
| A forged or replayed organization sign-in | Signature checked against the provider's keys, `none` and HMAC refused, issuer, audience, expiry and nonce checked, state used once |
| One organization identity taking over another's account | An account is bound to one provider subject; a second subject with the same address is refused |
| A revoked CAC | Direct mode checks the issuing CAs' CRLs and fails closed; proxy mode relies on the gateway's check |
| A Unit Manager re-keying a member's CAC link to their own card | A proven EDIPI is changed only by Vantage support, with a reason; any change is audited, ends the account's sessions and tells the person |
| A second account splitting a Marine's record at a transfer | Invitations are accepted into the existing account; a new account for an address that has one is refused |
| Test-only bearer sign-in left on in a deployment | `VANTAGE_TEST` needs `NODE_ENV=test` and is refused in production; the MCEN profile runs only as production |
| A workbook that expands without limit | Real expanded size charged against the limit |
| Malware in an upload | clamd scan of every upload; optionally refuse what could not be scanned |
| Mail delivery aimed at the host's own network | Private and reserved addresses refused |
| A copy of the whole instance walking out | Browser downloads can be turned off; every other Lead Vantage Administrator is notified of each one |
| CSRF / clickjacking | Client header, `SameSite`, `frame-ancestors 'none'` |
| Malicious upload | Type proven by content and extension, size cap, cleaned filename, attachment disposition, `nosniff` and a sandboxed download, no inline render |
| A file sent by email that cannot be called back, or sent to the wrong place | Files by email only after a clean scan now, to allow-listed addresses, over a relay connection proven TLS first, with the sender's confirmation; each file's name, size, SHA-256 and verdict and each Marine in the trail before the first email (ADR-0049) |
| Reading a team message one was not sent | Opens only for its sender and the Marines it went to while members of its Unit Instance, on the application's host; the same 404 for everyone else (ADR-0049) |
| A Marine's Analysis or report counting another Unit Instance's units | One subject rule (`subjectUnits`) reads one instance's units where the reader opens the Marine; another instance's unit is 403 `cross_instance`; the reports, the library and the member page write their entry in each unit read (ADR-0050) |
| Learning from a person filter where someone serves or what they did elsewhere | The filter is read inside the trail; an unknown id, one from another Unit Instance and one with nothing there get the same empty page; exports name it by id only. The time a read takes is not hidden and grows with the person's entries elsewhere (ADR-0050) |
| Reading another person's activity through Your activity | The route reads the session's person only; no parameter names anyone; rows carry no address, no unit field and no id of anyone (ADR-0050) |
| A leader outside a Marine's chain, a console role or Vantage staff reading the Marine's statistics | `subjectUnits` decides before anything is read: 403 `forbidden`, or `cross_instance` for another instance's unit; nothing logged as read (ADR-0051) |
| Statistics used to rank or score Marines against each other | Each Marine's own history only: no comparison, ranking, composite score or projection, and nothing about pages opened or time spent; each read logged in every unit read (ADR-0051) |
| Prompt injection via records | Data labeled untrusted; no tool access; output is a draft |
| Disk full | Write refusal near the size threshold; backups from the console |
| Tracking pixel in imported mail | Remote images stripped, never fetched; the reader is told |
| Script in an email body | Allowlist sanitizer; scripts and handlers dropped before storage |
| Reading a government mailbox from the wrong cloud | The national cloud is declared, never inferred from an address |
| Content leaking into analytics | Closed catalog with scalar-only properties; undeclared values dropped |
| De-anonymizing a small cohort | Breakdowns under three contributors withheld, each range of dates on its own (see Authorization) |
| Vantage staff on a read-only grant writing on a record, or being asked or told about it | `speaks()` recomputes permissions without Vantage access; such a reader reads the discussion and nothing more (ADR-0031) |
| A mention or a notice reaching someone outside the record's Unit Instance, or one who can no longer open it | Mentions looked up in the record's Unit Instance only, at most 10 a message; every notice checked again when read and not shown otherwise; no words in a notice about a record (ADR-0031) |
| A list cut to its length before its rows were checked, hiding records the reader may see or padding a page | Readability decided in SQL or in batches before the limit; each returned row checked again; a cut list says so (ADR-0032) |
| One person tying up the server with large renders or spans | A few renders at a time (429 `exports_busy`); spans and dates validated; oversized exports refused after a count (ADR-0032) |
