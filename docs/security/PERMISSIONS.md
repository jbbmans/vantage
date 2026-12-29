# Permissions

_Drawn from `shared/permissions.ts` and `server/authz/privilegedRoutes.ts` by `scripts/permissions-doc.ts`. Change
the code, then run `node scripts/permissions-doc.ts --write`. A test fails while this file differs from what the
script draws, so it always says what the code decides._

Vantage decides what a person may do from permissions, never from the name of a role. A role is a named set of
permissions. There are three tiers, each held separately:

- **Unit permissions** decide who reads and changes Marines’ work. They are held through a role in a unit and carry
  down the chain of command into every unit beneath it, never up.
- **Unit Instance permissions** run one Unit Instance from the Unit Manager console: its people, units, roles,
  configuration and records management. Three of them carry a structural unit permission (below); none reads a
  Marine’s records.
- **Platform permissions** run the service from the Vantage Administrator console. They carry no unit permission;
  Vantage staff see inside a Unit Instance only through an approved Vantage access.

The server checks every request. A page that hides a button is a convenience, never the control.

## Unit permissions

The roles below are the ones every new unit starts with. Someone who holds **Manage roles** may
define others, each below their own role and carrying no permission they lack. The table says what each starting
role holds, as the server reads it: the Unit Leader holds **Full unit authority**, which carries 20
of the 21 permissions, every one except those a role must name.

| Role | Who holds it | What it is for |
|---|---|---|
| Marine | Everyone in the unit | Everyone gets this. Sees their own record and the unit roster. |
| NCO | Those granted it | Sees shared work and can post unit tasks and goals. |
| Fire Team Leader | Those granted it | Adds member-record visibility and counseling to NCO tasking. |
| SNCO | Those granted it | Can correct shared records, export, and review the unit access log. |
| SNCOIC | Those granted it | Runs unit administration: members, roles, sub-units, audit, and export. |
| Unit Leader | The unit’s leader | Every permission in this unit and the units beneath it. The unit owner receives this role. |

### Visibility

| Permission | What it allows | Marine | NCO | Fire Team Leader | SNCO | SNCOIC | Unit Leader |
|---|---|---|---|---|---|---|---|
| **View unit** (`VIEW_UNIT`) | See the unit and its roster. | Yes | Yes | Yes | Yes | Yes | Yes |
| **View shared records** (`VIEW_RECORDS`) | See work members have shared with the unit. Never shows private entries. | No | Yes | Yes | Yes | Yes | Yes |
| **Open member records** (`VIEW_MEMBER_DETAIL`) | Open a Marine’s full page, readiness, and evaluation input. Every open is logged. | No | No | Yes | Yes | Yes | Yes |
| **View access log** (`VIEW_AUDIT`) | See who has been reading records in this unit. | No | No | No | Yes | Yes | Yes |

### Work

| Permission | What it allows | Marine | NCO | Fire Team Leader | SNCO | SNCOIC | Unit Leader |
|---|---|---|---|---|---|---|---|
| **Post tasks and projects** (`CREATE_SHARED_WORK`) | Assign tasking and projects to members of the unit. | No | Yes | Yes | Yes | Yes | Yes |
| **Post goals** (`CREATE_SHARED_GOALS`) | Set targets the whole unit can see and track against. | No | Yes | Yes | Yes | Yes | Yes |
| **Edit others’ records** (`MANAGE_RECORDS`) | Correct a Marine’s shared entry. Cannot touch private entries. | No | No | No | Yes | Yes | Yes |
| **Counsel members** (`COUNSEL`) | Record counselings, award recommendations and duty for members of the unit. | No | No | Yes | Yes | Yes | Yes |
| **Export unit data** (`EXPORT_DATA`) | Download unit records, dashboards, and command briefs. | No | No | No | Yes | Yes | Yes |
| **Claim work** (`CLAIM_WORK`) | Take a document off the queue to signal you are working it. Does not let you change its figures. | Yes | Yes | Yes | Yes | Yes | Yes |
| **Edit work detail** (`EDIT_WORK`) | Change a document’s own fields. Values that came off an imported sheet stay read-only for everyone. | No | No | Yes | Yes | Yes | Yes |
| **Resolve work** (`RESOLVE_WORK`) | Close a document out, or reopen one that was closed too early. | Yes | Yes | Yes | Yes | Yes | Yes |
| **Reassign work** (`REASSIGN_WORK`) | Move a document to somebody else, or release a claim somebody is sitting on. | No | No | No | Yes | Yes | Yes |

### Duty

| Permission | What it allows | Marine | NCO | Fire Team Leader | SNCO | SNCOIC | Unit Leader |
|---|---|---|---|---|---|---|---|
| **Review duty** (`REVIEW_DUTY`) | Approve, return or reject duty Marines stood for the unit, and reopen a decision. Works with View shared records, which lets the reviewer read it. Never your own duty. | No | No | No | Yes | Yes | Yes |
| **Override duty points** (`OVERRIDE_DUTY_POINTS`) | Approve duty with points other than the scoring gives, or change approved points, each time with a written reason that is kept. Never your own duty. | No | No | No | No | Yes | Yes |
| **Approve own duty** (`APPROVE_OWN_DUTY`) | Approve duty you stood yourself, at the points the scoring gives, with no second reviewer. A role names it when the role is made, and it counts only for a Marine someone else granted that role: leading a unit or holding full unit authority does not include it, and nobody gives it to themselves. | No | No | No | No | No | No |

### Running the unit

| Permission | What it allows | Marine | NCO | Fire Team Leader | SNCO | SNCOIC | Unit Leader |
|---|---|---|---|---|---|---|---|
| **Work the support queue** (`VIEW_SUPPORT`) | Read and answer help requests, including sign-in trouble. Never shows the contents of anyone’s email. | No | No | No | No | Yes | Yes |
| **Manage members** (`MANAGE_MEMBERS`) | Invite Marines, enroll existing accounts, and move them between units. | No | No | No | No | Yes | Yes |
| **Manage roles** (`MANAGE_ROLES`) | Create roles and assign them. Only roles below your own. | No | No | No | No | Yes | Yes |
| **Manage units** (`MANAGE_UNITS`) | Rename this unit and create or archive the units beneath it. | No | No | No | No | Yes | Yes |
| **Full unit authority** (`ADMINISTRATOR`) | Every permission in this unit and the units beneath it, as its Unit Leader holds, except approving your own duty, which a role must name. A unit permission: it is not a Unit Manager or Vantage Administrator role, and confers nothing in the units above. | No | No | No | No | No | Yes |

### Rules that hold whatever the role

- **Named only.** **Approve own duty** counts only when a role names it as the role is made, and only for a holder someone else
  granted the role. Leading a unit and full unit authority do not include it, and nobody grants it to themselves.
- **Reading records is never self-granted.** **View shared records**, **Open member records**, **Export unit data** and **Full unit authority** read what Marines keep. Nobody gives themselves one through
  Unit Instance authority.
- **Granting stays below one’s own.** A role is granted, invited or put on a join code only by someone who could have
  defined it: below their own position, with no permission they lack.
- **Private stays private.** No unit permission, Unit Instance permission or Vantage access shows a Marine’s private
  entries to anyone else. They leave the service only inside a backup of the whole service (**Backups and recovery**),
  which is refused unless browser backups are allowed, and of which every other holder of that permission is told.

## Unit Instance permissions

The Unit Manager console. Lead Unit Managers and Unit Managers are its Unit Managers. A Unit Instance role
counts only while its holder is a member of a unit of that Unit Instance, and nobody grants, extends or changes
their own.

| Role | What it is for |
|---|---|
| Lead Unit Manager | A Unit Manager who also assigns the Unit Instance’s roles, decides whether Vantage support needs approval, and runs retention, holds and the privacy inventory. Does not read Marines’ records. |
| Unit Manager | Runs the Unit Instance’s structure and configuration: members, units and teams, billets, unit roles, duty and training configuration, work settings, the personnel feed and its exports. Reads the audit trail. Does not read Marines’ records. |
| Records Officer | Retention schedules, legal holds, the privacy inventory and the audit trail. |
| Unit Auditor | Reads the audit trail and the privacy inventory. Changes nothing. |

| Permission | What it allows | Lead Unit Manager | Unit Manager | Records Officer | Unit Auditor |
|---|---|---|---|---|---|
| **Open the Unit Manager console** (`org.view`) | See the Unit Instance’s overview and settings. | Yes | Yes | Yes | Yes |
| **Unit Instance settings** (`org.settings`) | Rename the Unit Instance and post announcements to its members. Enterprise settings are not here: Vantage Administrators hold those. | Yes | Yes | No | No |
| **Unit Instance roles and Vantage access policy** (`org.owners`) | Assign and remove Lead Unit Managers, Unit Managers, Records Officers and Unit Auditors, never your own role, and choose whether Vantage support needs approval to look. | Yes | No | No | No |
| **Members** (`org.members`) | Enroll, move and remove members anywhere in the Unit Instance; unlock and sign them out. | Yes | Yes | No | No |
| **Units** (`org.units`) | Create, rename, move and archive units, and transfer a unit’s leadership to someone else. | Yes | Yes | No | No |
| **Unit roles** (`org.roles`) | Define unit roles and grant them to others, below the Unit Leader. Does not read records, and never grants you one that does. | Yes | Yes | No | No |
| **Unit configuration** (`org.config`) | Billets, duty types, training requirements, work settings, report defaults and the command’s document guidance (its approved SOPs and validated SME workflows), within the limits Vantage sets for every Unit Instance. Never sign-in, security or audit settings. | Yes | Yes | No | No |
| **Personnel feed** (`org.personnel`) | Load the roster extract that keeps names, ranks and EAS current, and separates people who left. | Yes | Yes | No | No |
| **Export structure** (`org.export`) | Download the Unit Instance’s structure: units, unit roles, members and who holds which role. Shared work is exported unit by unit, by those whose unit role allows it. | Yes | Yes | No | No |
| **Retention** (`org.retention`) | Set how long the Unit Instance’s records are kept, and run disposition. | Yes | No | Yes | No |
| **Legal holds** (`org.holds`) | Place and release holds that stop records being disposed of. | Yes | No | Yes | No |
| **Audit trail** (`org.audit`) | Read who did what in the Unit Instance, in its tamper-evident trail. | Yes | Yes | Yes | Yes |
| **Privacy inventory** (`org.privacy`) | See what personal information the Unit Instance holds, and why. | Yes | No | Yes | Yes |
| **Approve Vantage access** (`org.access`) | Approve, deny or end a Vantage support request to look at the Unit Instance’s data. | Yes | No | No | No |

Three Unit Instance permissions carry a structural unit permission into every unit of the Unit Instance, with
**View unit**. None of them reads records, member detail or the access log.

| Unit Instance permission | Carries in every unit |
|---|---|
| **Members** | Manage members |
| **Units** | Manage units |
| **Unit roles** | Manage roles |

## The Team console

A Fire Team Leader who holds no Unit Instance role is admitted to the Team console, at the address of the Unit Manager
console. Admission is decided afresh from three things, all in the same unit (`shared/teamConsole.ts`):

- they are a member of the unit, and it is not the top unit of its Unit Instance;
- their billet there is Fire Team Leader. Capitals, spaces and punctuation are ignored; any other wording, Assistant
  Fire Team Leader for one, does not count;
- they lead the unit, or roles granted to them in that unit, above the default Marine role, carry **View shared records**, **Open member records**, **Counsel members** and **Post tasks and projects**
  between them. A role held in a unit above it does not count.

Losing any one of them closes it. It is not offered in the demonstration. Admission grants nothing: the console shows
the team’s dashboard and roster and links to the app’s own pages, and each is read under the unit permissions the
person already holds there. It opens no Unit Instance settings and no team they are not admitted for. Someone who also
holds a Unit Instance role opens the Unit Manager console, which offers the Team console beside it.

## Platform permissions

The Vantage Administrator console. Lead Vantage Administrators and Vantage Administrators are its administrators;
everyone who holds a platform role is Vantage staff. Nobody grants or removes their own platform role, and no
Vantage Administrator names themselves a Unit Manager.

| Role | What it is for |
|---|---|
| Lead Vantage Administrator | Everything at platform level, including Vantage staff and backups. |
| Vantage Administrator | Unit Instances and their Unit Managers, platform settings and feature flags, controlled maintenance, account support, email, AI and integrity. Not Vantage staff, not backups. |
| Vantage Support | Account sign-in help and the support queue; may request access to a Unit Instance. |
| Vantage Auditor | Reads the platform audit trail and verifies integrity. Changes nothing. |

| Permission | What it allows | Lead Vantage Administrator | Vantage Administrator | Vantage Support | Vantage Auditor |
|---|---|---|---|---|---|
| **Open the Vantage Administrator console** (`platform.view`) | See the service’s health and the Unit Instances on it. | Yes | Yes | Yes | Yes |
| **Unit Instances** (`platform.orgs`) | Create, rename, suspend and restore Unit Instances, and name the first Lead Unit Manager of one that has none, never yourself. Not their data. | Yes | Yes | No | No |
| **Unit Manager assignment** (`platform.managers`) | Add and remove Lead Unit Managers and Unit Managers in any Unit Instance, never yourself. Its Lead Unit Managers are told each time. Not its data. | Yes | Yes | No | No |
| **Platform settings** (`platform.settings`) | The service’s name, announcements, feature flags and operational limits; the official policy and system guidance the document diagnoser cites in every Unit Instance; and the approved course sources whose catalogs verify course values. | Yes | Yes | No | No |
| **Controlled maintenance** (`platform.maintenance`) | Start and end maintenance mode, with a reason, and run the database maintenance tasks. Every step is audited. | Yes | Yes | No | No |
| **Account support** (`platform.accounts`) | Find an account and help it sign in: unlock, sign out, temporary password, reset a second factor. | Yes | Yes | Yes | No |
| **Vantage staff** (`platform.staff`) | Grant and remove platform roles, never your own. | Yes | No | No | No |
| **Request Vantage access** (`platform.access`) | Ask a Unit Instance for time-limited, read-only access to its data, with a reason. | Yes | Yes | Yes | No |
| **Support queue** (`platform.support`) | Read and answer help requests that belong to no Unit Instance, such as sign-in trouble. | Yes | Yes | Yes | No |
| **Platform audit trail** (`platform.audit`) | Read the platform’s own actions and verify the integrity of every trail. | Yes | Yes | No | Yes |
| **Email** (`platform.email`) | How the service sends mail, and what it has sent. | Yes | Yes | No | No |
| **AI** (`platform.ai`) | GenAI.mil models, budgets and whether AI is offered. | Yes | Yes | No | No |
| **Backups and recovery** (`platform.data`) | Back up the whole service, and restore it. | Yes | No | No | No |
| **Usage** (`platform.usage`) | How the service is used and where it fails, without anyone’s content. | Yes | Yes | No | Yes |

## Vantage access

Vantage staff who hold **Request Vantage access** ask a Unit Instance for access, with a reason and a
length of 15 minutes to 24 hours. Once it is approved (by someone who holds
**Approve Vantage access**, unless the Unit Instance chose to be told instead), it carries **View unit**, **View shared records** and **View access log** in each
unit of that Unit Instance until it ends. It never opens member detail, never changes anything, and every read is
in the trail.

## Privileged routes

Every route that changes something through either console or unit administration, and every download of many
records, is listed here: 153 in all. Each says who may call it, whether the session must have
confirmed the person recently, and what it writes to the audit trail. A refusal is itself written to the trail.
tests/server/privilegedRoutes.test.ts fails for a route added without an entry, an entry for a route that no longer
exists, or a route an ordinary member can reach.

### The Vantage Administrator console

Vantage staff only. Every route asks the person to confirm it is them, as the console’s own guard does.

| Method | Path | Who may call it | Confirm it is you | Audit trail entries | Note |
|---|---|---|---|---|---|
| POST | `/api/platform/sign-in-health/oidc-check` | Platform settings | Yes | `oidc_checked` |  |
| PUT | `/api/platform/runtime` | Platform settings | Yes | `edit_configuration` |  |
| PUT | `/api/platform/brand/mark` | Platform settings | Yes | `service_mark_changed`, `upload_rejected` | A PNG, checked for type, size and shape and scanned; kept once the scan is done and the sender still may (ADR-0078). |
| DELETE | `/api/platform/brand/mark` | Platform settings | Yes | `service_mark_changed` |  |
| POST | `/api/platform/settings/restore` | Platform settings | Yes | `setting_restored`, `edit_configuration`, `limit_changed` | Puts a setting back to what it held before one change in the service’s history, through the same checks as a typed value (ADR-0074). Never a security control (a second approval) nor an announcement or window. |
| PUT | `/api/platform/settings/drafts/:setting` | Platform settings | Yes | `setting_drafted` | Drafts a value for one of the service’s settings, checked as a typed value is and not in force (ADR-0075). Never a security control nor an announcement or window. |
| DELETE | `/api/platform/settings/drafts/:setting` | Platform settings | Yes | `setting_draft_discarded` |  |
| DELETE | `/api/platform/settings/drafts` | Platform settings | Yes | `setting_draft_discarded` |  |
| POST | `/api/platform/settings/drafts/publish` | Platform settings | Yes | `settings_published`, `edit_configuration`, `limit_changed` | Puts every draft in force together, each through the path a typed value takes; refused whole if one is stale or refused. |
| POST | `/api/platform/maintenance` | Controlled maintenance | Yes | `maintenance_on`, `maintenance_off` |  |
| POST | `/api/platform/maintenance/tasks/:task` | Controlled maintenance | Yes | `maintenance_task` |  |
| POST | `/api/platform/jobs/:name/run` | Controlled maintenance | Yes | `job_run`, `session_expired`, `vantage_access_expired`, `vantage_access_lapsed`, `role_expired`, `org_role_expired`, `maintenance_on`, `maintenance_off`, `maintenance_window_started`, `maintenance_window_missed`, `work_claim_expired`, `case_history_anchor`, `audit_chain_anchored`, `backup`, `restore_drill`, `database_upkeep`, `demo_access_expired`, `unit_leader_ended`, `org_role_ended`, `work_claim_released_on_departure` | Only a job this process runs that may be started by hand, and not while it runs. The run writes its job's own entries as the service, as on its schedule. Upkeep by hand runs whether due or not, never during maintenance. |
| POST | `/api/platform/maintenance/schedule` | Controlled maintenance | Yes | `maintenance_scheduled` | At least a minute and at most 30 days ahead, planned to last a week at most, never overlapping another. At its start the service closes on its own, in the trail as maintenance_on by the service, and at its planned end it opens again as maintenance_off by the service. |
| PATCH | `/api/platform/maintenance/schedule/:id` | Controlled maintenance | Yes | `maintenance_rescheduled` | Anything before it starts; while it holds the service closed, only its planned end, within a week of its start. |
| POST | `/api/platform/maintenance/schedule/:id/cancel` | Controlled maintenance | Yes | `maintenance_window_cancelled` | Only while it has not started. |
| PUT | `/api/platform/limits/:key` | Platform settings | Yes | `limit_changed` | Never above the deployment’s value or below the floor. A security-relevant limit only with an approval the caller asked for, for exactly this value, used once. |
| POST | `/api/platform/limits/:key/approvals` | Platform settings | Yes | `limit_change_requested` | Security-relevant limits only; one open request per limit and person, lapsing after 24 hours. |
| POST | `/api/platform/limit-approvals/:id/approve` | Platform settings | Yes | `limit_change_approved` | Never by the one who asked. |
| POST | `/api/platform/limit-approvals/:id/deny` | Platform settings | Yes | `limit_change_denied` | Never by the one who asked; a note is required. |
| POST | `/api/platform/limit-approvals/:id/cancel` | Platform settings | Yes | `limit_change_cancelled` | The one who asked only. |
| POST | `/api/platform/announcements` | Platform settings | Yes | `announcement_posted` | Shown across the service from its start to its end; ten showing or waiting at most. |
| PATCH | `/api/platform/announcements/:id` | Platform settings | Yes | `announcement_edited` | One that is showing keeps its start. |
| POST | `/api/platform/announcements/:id/withdraw` | Platform settings | Yes | `announcement_withdrawn` | Never deleted; it stays in its history. |
| POST | `/api/platform/upgrades/:id/review` | Controlled maintenance | Yes | `upgrade_reviewed` | Only an upgrade that failed or lost rows, once. |
| PUT | `/api/platform/orgs/:orgId/features/:flag` | Platform settings | Yes | `instance_feature_withheld`, `instance_feature_restored` | Only ever turns a feature off for one Unit Instance, or gives it back the service’s setting; its Lead Unit Managers are told. |
| POST | `/api/platform/ai/discover` | AI | Yes | None | Asks the configured model provider which models it offers. It changes nothing; choosing models is a settings change (PUT /runtime). |
| POST | `/api/platform/ai/unlock` | AI | Yes | `ai_unlocked` |  |
| POST | `/api/platform/maradmins/sync` | Platform settings | Yes | `sync_maradmins` |  |
| POST | `/api/platform/case-guidance` | Platform settings | Yes | `official_guidance_added` | Official policy or official system guidance only, cited. Replacing an entry retires it in the same step. |
| POST | `/api/platform/case-guidance/:id/retire` | Platform settings | Yes | `official_guidance_retired` | Never removed; a reason is required. |
| POST | `/api/platform/course-sources` | Platform settings | Yes | `course_source_registered` | Names the authorization that approves the source for Vantage. Never edited; the other Vantage Administrators who hold Platform settings are told. |
| POST | `/api/platform/course-sources/:id/withdraw` | Platform settings | Yes | `course_source_withdrawn` | Never removed; a reason is required. What was verified against it stays verified and says the source was withdrawn. |
| POST | `/api/platform/course-sources/:id/import` | Platform settings | Yes | `course_catalog_staged`, `upload_rejected` | Reads, scans and counts a catalog file the source publishes. Nothing answers from it until it is applied. |
| POST | `/api/platform/course-sources/:id/loads/:loadId/apply` | Platform settings | Yes | `course_catalog_applied` | Only the file the page showed (its hash). The catalog it replaces is kept. |
| POST | `/api/platform/course-sources/:id/loads/:loadId/discard` | Platform settings | Yes | `course_catalog_discarded` | Only a file not yet applied. |
| POST | `/api/platform/email/check` | Email | Yes | `email_setup_checked` |  |
| POST | `/api/platform/email/test` | Email | Yes | None | Sends one test message. The mail log (email_log) records it, not the audit trail. |
| POST | `/api/platform/orgs` | Unit Instances | Yes | `organization_created` |  |
| PATCH | `/api/platform/orgs/:orgId` | Unit Instances | Yes | `organization_updated` |  |
| POST | `/api/platform/orgs/:orgId/status` | Unit Instances | Yes | `organization_restored`, `organization_suspended`, `organization_archived`, `vantage_access_withdrawn`, `vantage_access_ended` |  |
| POST | `/api/platform/orgs/:orgId/owner` | Unit Instances | Yes | `org_owner_named`, `platform_owner_named` |  |
| POST | `/api/platform/demo-instances` | Unit Instances | Yes | `demo_instance_created`, `organization_created` | A Unit Instance of invented people, work and records (ADR-0076); its invented people never sign in. |
| POST | `/api/platform/demo-instances/:orgId/people` | Unit Instances | Yes | `demo_person_added` | Only into a demonstration instance: an ordinary account each, made with a temporary password unless the email has one, and the access chosen until a date. What the access reads is invented. |
| DELETE | `/api/platform/demo-instances/:orgId/people/:userId` | Unit Instances | Yes | `demo_access_ended`, `unit_leader_ended`, `org_role_ended`, `work_claim_released_on_departure` | The account stays the person’s. |
| POST | `/api/platform/demo-instances/:orgId/fresh-copy` | Unit Instances | Yes | `demo_instance_refreshed`, `demo_instance_created`, `organization_created`, `organization_archived`, `vantage_access_withdrawn`, `vantage_access_ended`, `unit_leader_ended`, `org_role_ended`, `work_claim_released_on_departure` | A new instance from the invented data with the same people; the old one archived, nothing deleted. |
| POST | `/api/platform/orgs/:orgId/managers` | Unit Manager assignment | Yes | `org_role_granted`, `platform_manager_assigned` |  |
| DELETE | `/api/platform/orgs/:orgId/managers/:userId/:role` | Unit Manager assignment | Yes | `org_role_revoked`, `platform_manager_removed` |  |
| POST | `/api/platform/accounts/:userId/unlock` | Account support | Yes | `account_unlock` |  |
| POST | `/api/platform/accounts/:userId/logout` | Account support | Yes | `force_logout` |  |
| POST | `/api/platform/accounts/:userId/temporary-password` | Account support | Yes | `temporary_password`, `vantage_account_support` | A second staff member’s approval when the account holds authority. |
| POST | `/api/platform/accounts/:userId/reset-mfa` | Account support | Yes | `reset_mfa`, `vantage_account_support` | A second staff member’s approval when the account holds authority. |
| POST | `/api/platform/accounts/:userId/edipi` | Account support | Yes | `edipi_corrected`, `vantage_account_support` | A second staff member’s approval when the account holds authority. |
| POST | `/api/platform/accounts/:userId/deactivate` | Account support | Yes | `deactivate_account`, `vantage_account_support` |  |
| POST | `/api/platform/accounts/:userId/reactivate` | Account support | Yes | `reactivate_account`, `vantage_account_support` |  |
| POST | `/api/platform/accounts/:userId/credential-approvals` | Account support | Yes | `credential_change_requested` |  |
| POST | `/api/platform/credential-approvals/:id/approve` | Account support | Yes | `credential_change_approved` | Never by the requester or the account; platform.staff as well when the account is staff. |
| POST | `/api/platform/credential-approvals/:id/deny` | Account support | Yes | `credential_change_denied` | Never by the requester or the account; platform.staff as well when the account is staff. |
| POST | `/api/platform/credential-approvals/:id/cancel` | Account support | Yes | `credential_change_cancelled` | The requester only. |
| POST | `/api/platform/accounts/sign-in-details` | Account support | Yes | `sign_in_details_sent` |  |
| POST | `/api/platform/staff` | Vantage staff | Yes | `staff_role_granted` |  |
| DELETE | `/api/platform/staff/:userId/:role` | Vantage staff | Yes | `staff_role_revoked`, `vantage_access_withdrawn`, `vantage_access_ended` |  |
| POST | `/api/platform/access` | Request Vantage access | Yes | `vantage_access_requested`, `vantage_access_started` |  |
| POST | `/api/platform/access/:id/end` | Request Vantage access | Yes | `vantage_access_withdrawn`, `vantage_access_ended` | One’s own access; another staff member’s with platform.staff. |
| POST | `/api/platform/integrity/anchor` | Platform settings | Yes | `case_history_anchor`, `case_history_anchor_requested`, `audit_chain_anchored` |  |
| POST | `/api/platform/integrity/verify` | Platform audit trail | Yes | `audit_anchor_verified` |  |
| POST | `/api/platform/holds` | Backups and recovery | Yes | `legal_hold_placed` |  |
| DELETE | `/api/platform/holds/:id` | Backups and recovery | Yes | `legal_hold_released` |  |
| POST | `/api/platform/import` | Backups and recovery | Yes | `instance_import` | Replaces the whole service from an archive; every session ends. |
| GET | `/api/platform/audit/export` | Platform audit trail | Yes | `platform_audit_exported` |  |
| GET | `/api/platform/backup` | Backups and recovery | Yes | `backup` | Only while browser backups are allowed; every other holder of platform.data is told. |
| GET | `/api/platform/export` | Backups and recovery | Yes | `instance_export` | Only while browser backups are allowed; every other holder of platform.data is told. |

### The Unit Manager console

One Unit Instance at a time, by its id in the path, for those who hold the Unit Instance permission named.

| Method | Path | Who may call it | Confirm it is you | Audit trail entries | Note |
|---|---|---|---|---|---|
| PATCH | `/api/orgs/:orgId` | Unit Instance settings, or Unit Instance roles and Vantage access policy | Yes | `organization_updated` | Renaming takes org.settings; the Vantage access policy takes org.owners. |
| PUT | `/api/orgs/:orgId/welcome` | Unit Instance settings | Yes | `welcome_message_updated` | Plain text, shown to the Unit Instance’s members on Today; blank removes it. Kept in its setting history. |
| PUT | `/api/orgs/:orgId/brand` | Unit Instance settings | Yes | `unit_brand_updated` | Palette, density and text size for its members who have not chosen; null follows the service’s (ADR-0078). |
| PUT | `/api/orgs/:orgId/brand/mark` | Unit Instance settings | Yes | `unit_mark_changed`, `upload_rejected` | A PNG, checked for type, size and shape and scanned; kept once the scan is done and the sender still may (ADR-0078). |
| DELETE | `/api/orgs/:orgId/brand/mark` | Unit Instance settings | Yes | `unit_mark_changed` |  |
| PUT | `/api/orgs/:orgId/modules` | Unit Instance settings | Yes | `unit_modules_updated` | The modules its people are offered, sent whole; one it does not name follows the service’s (ADR-0079). |
| PUT | `/api/orgs/:orgId/today-layout` | Unit Instance settings | Yes | `unit_today_layout_updated` | Today’s panels and their order for its people who have not arranged their own; null follows the service’s (ADR-0080). |
| POST | `/api/orgs/:orgId/settings/restore` | Unit Instance settings, or Unit Instance roles and Vantage access policy, or Unit configuration | Yes | `instance_setting_restored`, `organization_updated`, `unit_settings_updated`, `welcome_message_updated`, `unit_brand_updated`, `unit_modules_updated`, `unit_today_layout_updated` | Puts a setting back to what it held before one change in the Unit Instance’s history (ADR-0074). Each setting takes its own permission: the name org.settings, Vantage access org.owners, work and reports org.config. |
| PUT | `/api/orgs/:orgId/settings/drafts/:setting` | Unit Instance settings, or Unit Instance roles and Vantage access policy, or Unit configuration | Yes | `instance_setting_drafted` | Drafts a value for one of the Unit Instance’s settings, checked as a typed value is and not in force (ADR-0075). Each setting takes its own permission, as for putting a value back. |
| DELETE | `/api/orgs/:orgId/settings/drafts/:setting` | Unit Instance settings, or Unit Instance roles and Vantage access policy, or Unit configuration | Yes | `instance_setting_draft_discarded` |  |
| DELETE | `/api/orgs/:orgId/settings/drafts` | Unit Instance settings, or Unit Instance roles and Vantage access policy, or Unit configuration | Yes | `instance_setting_draft_discarded` | Only the drafts the caller’s role covers. |
| POST | `/api/orgs/:orgId/settings/drafts/publish` | Unit Instance settings, or Unit Instance roles and Vantage access policy, or Unit configuration | Yes | `instance_settings_published`, `organization_updated`, `unit_settings_updated`, `welcome_message_updated`, `unit_brand_updated`, `unit_modules_updated`, `unit_today_layout_updated` | Puts every draft in force together, each through the path a typed value takes; refused whole if the caller’s role does not cover one, or one is stale or refused. |
| POST | `/api/orgs/:orgId/announcements` | Unit Instance settings | Yes | `instance_announcement_posted` | Shown only to the Unit Instance’s members and in its console; five showing or waiting at most. |
| PATCH | `/api/orgs/:orgId/announcements/:id` | Unit Instance settings | Yes | `instance_announcement_edited` | Only the Unit Instance’s own; one that is showing keeps its start. |
| POST | `/api/orgs/:orgId/announcements/:id/withdraw` | Unit Instance settings | Yes | `instance_announcement_withdrawn` | Only the Unit Instance’s own; never deleted. |
| POST | `/api/orgs/:orgId/roles` | Unit Instance roles and Vantage access policy | Yes | `org_role_granted` | Never one’s own role, nor to an account the granter opened that has not proven itself. |
| DELETE | `/api/orgs/:orgId/roles/:userId/:role` | Unit Instance roles and Vantage access policy | Yes | `org_role_revoked` | Never the last Lead Unit Manager. |
| POST | `/api/orgs/:orgId/members/:userId/unlock` | Members | Yes | `account_unlock` |  |
| POST | `/api/orgs/:orgId/members/:userId/logout` | Members | Yes | `force_logout`, `shared_account_notice` |  |
| DELETE | `/api/orgs/:orgId/members/:userId` | Members | Yes | `removed_from_organization`, `unit_leader_ended`, `org_role_ended`, `work_claim_released_on_departure` |  |
| POST | `/api/orgs/:orgId/accounts/import` | Members | Yes | `accounts_imported`, `account_imported`, `create_unit`, `unit_role_withheld`, `upload_rejected` | Writes only when applied (apply=1); a plan writes nothing. |
| POST | `/api/orgs/:orgId/accounts/sign-in-details` | Members | Yes | `sign_in_details_sent` |  |
| POST | `/api/orgs/:orgId/units/:unitId/leader` | Units | Yes | `unit_leader_set` |  |
| POST | `/api/orgs/:orgId/personnel/sync` | Personnel feed | Yes | `personnel_sync_planned`, `personnel_sync`, `personnel_sync_update`, `personnel_profile_updated`, `personnel_separated`, `personnel_reactivated`, `personnel_restored`, `org_role_restored`, `unit_leader_set`, `upload_rejected`, `unit_leader_ended`, `org_role_ended`, `work_claim_released_on_departure` | Separating a Unit Instance role holder also takes org.owners. |
| POST | `/api/orgs/:orgId/personnel/link` | Personnel feed | Yes | `personnel_link`, `personnel_unlink` | A Unit Instance role holder’s CAC is org.owners’ to change. |
| PUT | `/api/orgs/:orgId/retention/schedule` | Retention | Yes | `retention_schedule_saved` |  |
| POST | `/api/orgs/:orgId/retention/run` | Retention | Yes | `disposition_run` | Writes only when applied (apply=1) and something was disposed of. |
| POST | `/api/orgs/:orgId/holds` | Legal holds | Yes | `legal_hold_placed` |  |
| DELETE | `/api/orgs/:orgId/holds/:id` | Legal holds | Yes | `legal_hold_released` |  |
| POST | `/api/orgs/:orgId/billets` | Unit configuration | Yes | `billet_created` |  |
| PATCH | `/api/orgs/:orgId/billets/:id` | Unit configuration | Yes | `billet_updated`, `billet_retired`, `billet_restored` |  |
| POST | `/api/orgs/:orgId/duty-types` | Unit configuration | Yes | `duty_type_created` |  |
| POST | `/api/orgs/:orgId/duty-types/standard` | Unit configuration | Yes | `duty_types_standard_added` |  |
| PATCH | `/api/orgs/:orgId/duty-types/:id` | Unit configuration | Yes | `duty_type_updated`, `duty_type_retired`, `duty_type_restored` |  |
| POST | `/api/orgs/:orgId/error-report-types` | Unit configuration | Yes | `error_report_type_created` |  |
| POST | `/api/orgs/:orgId/error-report-types/standard` | Unit configuration | Yes | `error_report_types_standard_added` |  |
| PATCH | `/api/orgs/:orgId/error-report-types/:id` | Unit configuration | Yes | `error_report_type_updated`, `error_report_type_retired`, `error_report_type_restored` |  |
| POST | `/api/orgs/:orgId/training-requirements` | Unit configuration | Yes | `training_requirement_created` |  |
| PATCH | `/api/orgs/:orgId/training-requirements/:id` | Unit configuration | Yes | `training_requirement_updated`, `training_requirement_retired`, `training_requirement_restored` |  |
| PATCH | `/api/orgs/:orgId/configuration/settings` | Unit configuration | Yes | `unit_settings_updated` |  |
| POST | `/api/orgs/:orgId/duty-scoring` | Unit configuration | Yes | `duty_scoring_policy_published` |  |
| POST | `/api/orgs/:orgId/duty-scoring/:id/withdraw` | Unit configuration | Yes | `duty_scoring_policy_withdrawn` |  |
| POST | `/api/orgs/:orgId/case-guidance` | Unit configuration | Yes | `case_guidance_added` | An approved command SOP or a validated SME workflow, cited, with who approved it. Replacing an entry retires it in the same step. |
| POST | `/api/orgs/:orgId/case-guidance/:id/retire` | Unit configuration | Yes | `case_guidance_retired`, `case_example_withdrawn` | Never removed; a reason is required. An example its unit leaders validated is withdrawn the same way. |
| POST | `/api/orgs/:orgId/configuration/import` | Unit configuration | Yes | `unit_configuration_imported` | Writes only when applied (apply=1); a plan writes nothing. |
| POST | `/api/orgs/:orgId/access/:id/approve` | Approve Vantage access | Yes | `vantage_access_approved` |  |
| POST | `/api/orgs/:orgId/access/:id/deny` | Approve Vantage access | Yes | `vantage_access_denied` |  |
| POST | `/api/orgs/:orgId/access/:id/revoke` | Approve Vantage access | Yes | `vantage_access_revoked` |  |
| GET | `/api/orgs/:orgId/audit/export` | Audit trail | Yes | `organization_audit_exported` |  |
| GET | `/api/orgs/:orgId/export` | Export structure | Yes | `organization_export` | Structure only: units, unit roles, members and role holders. No records. |
| GET | `/api/orgs/:orgId/roster.csv` | Export structure | Yes | `organization_roster_exported` | No EDIPI, email address or records. |
| GET | `/api/orgs/:orgId/configuration/export` | Export structure | Yes | `unit_configuration_exported` |  |

### Unit administration

One unit at a time: a unit permission held there or above it, or carried there by a Unit Instance permission, or leading the unit.

| Method | Path | Who may call it | Confirm it is you | Audit trail entries | Note |
|---|---|---|---|---|---|
| POST | `/api/org/units` | Manage units | When it rests on Unit Instance authority | `create_unit`, `create_organization` | MANAGE_UNITS in the parent. With no parent it founds a Unit Instance, only while the platform allows self-service Unit Instances (never under MCEN). |
| PUT | `/api/org/units/:unitId` | Manage units | When it rests on Unit Instance authority | `edit_unit` |  |
| DELETE | `/api/org/units/:unitId` | Manage units | When it rests on Unit Instance authority | `archive_unit`, `unit_leader_ended`, `org_role_ended`, `work_claim_released_on_departure` |  |
| POST | `/api/org/units/:unitId/owner` | The unit’s leader, or Units | When it rests on Unit Instance authority | `transfer_ownership` |  |
| POST | `/api/org/units/:unitId/members` | Manage members | When it rests on Unit Instance authority | `add_member`, `unit_role_withheld` | Only Marines the caller already leads in the Unit Instance; anyone else is invited. |
| POST | `/api/org/units/:unitId/members/by-username` | Manage members | When it rests on Unit Instance authority | `invite_created`, `add_member`, `unit_role_withheld` | An active account by its exact username: an invitation in their notices, or, only for someone already in the same Unit Instance, added at once and told who did it. Never one’s own. |
| PUT | `/api/org/units/:unitId/members/:userId` | Manage members | When it rests on Unit Instance authority | `edit_membership` | Billet, primary unit, assignment dates, supervisor and check-in, above the Marine’s position; the Marine’s own billet and primary unit only for themselves (ADR-0017). |
| POST | `/api/org/units/:unitId/members/:userId/responsibilities` | Manage members | When it rests on Unit Instance authority | `add_responsibility` | Above the Marine’s position; never one’s own. |
| POST | `/api/org/responsibilities/:id/end` | Manage members | When it rests on Unit Instance authority | `end_responsibility` | MANAGE_MEMBERS in a unit of the Marine in that Unit Instance, above their position; never one’s own. |
| POST | `/api/org/units/:unitId/personnel/bulk` | Manage members | When it rests on Unit Instance authority | `personnel_bulk`, `edit_membership`, `add_responsibility`, `move_member`, `work_claim_released_on_departure`, `unit_role_withheld` | Every row is decided as its single change would be; a preview or any refused row changes nothing. |
| POST | `/api/org/units/:unitId/message` | Manage members | When it rests on Unit Instance authority | `team_message`, `team_message_file`, `team_message_recipient`, `team_message_refused` |  |
| POST | `/api/org/units/:unitId/members/:userId/move` | Manage members | When it rests on Unit Instance authority | `move_member`, `unit_leader_ended`, `work_claim_released_on_departure`, `unit_role_withheld` | MANAGE_MEMBERS in both units. |
| DELETE | `/api/org/units/:unitId/members/:userId` | Manage members | When it rests on Unit Instance authority | `remove_member`, `unit_leader_ended`, `org_role_ended`, `work_claim_released_on_departure` |  |
| POST | `/api/org/units/:unitId/invites` | Manage members | When it rests on Unit Instance authority | `invite_created` |  |
| DELETE | `/api/org/invites/:id` | Manage members | When it rests on Unit Instance authority | `invite_revoked` |  |
| POST | `/api/org/roles` | Manage roles | When it rests on Unit Instance authority | `create_role` | Below the caller’s own position and within the permissions they hold, unless they lead the unit or staff it through the Unit Instance. |
| PUT | `/api/org/roles/:roleId` | Manage roles | When it rests on Unit Instance authority | `edit_role` |  |
| DELETE | `/api/org/roles/:roleId` | Manage roles | When it rests on Unit Instance authority | `delete_role` |  |
| POST | `/api/org/team/:userId/roles` | Manage roles | When it rests on Unit Instance authority | `grant_role` | Never reach one’s own record-reading authority, nor give it to an account the granter opened that has not proven itself. |
| DELETE | `/api/org/team/:userId/roles/:roleId` | Manage roles | When it rests on Unit Instance authority | `revoke_role` |  |
| PUT | `/api/org/team/:userId/profile` | Manage members | When it rests on Unit Instance authority | `edit_member_profile` | Kept by the Unit Instance that holds the Marine’s primary unit. |
| POST | `/api/org/units/:unitId/join-codes` | Manage members | When it rests on Unit Instance authority | `unit_invite_created` |  |
| DELETE | `/api/org/units/:unitId/join-codes/:inviteId` | Manage members | When it rests on Unit Instance authority | `unit_invite_revoked` |  |
| POST | `/api/org/join-codes/:code/join` | The person, on their own account or records | No | `unit_invite_redeemed`, `unit_role_withheld` | Anyone signed in who holds a live join code joins with it; a role it carries from the person who opened the account is held back. |
| GET | `/api/org/units/:unitId/export` | Export unit data | No | `export` | The unit’s shared work, beneath it as well, for the dates asked or every date. Never private entries. |

### Downloads elsewhere

Downloads of many records, wherever they are mounted. Each holds only what its reader may read.

| Method | Path | Who may call it | Confirm it is you | Audit trail entries | Note |
|---|---|---|---|---|---|
| GET | `/api/me/export` | The person, on their own account or records | Yes | `export_personal` | Everything one keeps, or the categories one chooses: JSON, a ZIP with attachments, a workbook, or one category as CSV. |
| GET | `/api/reports/csv` | The person, on their own account or records, or Export unit data | No | `export_csv`, `build_report` | Another Marine’s activities take EXPORT_DATA in every unit read (one Unit Instance’s units where the reader opens their record) as well as opening their record there. |
| GET | `/api/reports/pdf` | The person, on their own account or records, or Open member records | No | `export_pdf`, `build_report` |  |
| GET | `/api/reports/analysis.pdf` | The person, on their own account or records, or Open member records | No | `export_pdf`, `build_report` |  |
| GET | `/api/report-center/export` | The person, on their own account or records, or Open member records, or Export unit data | No | `export_report`, `view_team_workload` | Any report as a PDF, CSV, workbook or JSON (ADR-0020). One’s own in every format; another Marine’s as a PDF by opening their record, otherwise with EXPORT_DATA as well; a unit’s only with EXPORT_DATA there. The workload report writes view_team_workload when it shows Marines. |

### Downloads that are not bulk

These read like downloads but hold no one’s records, or only one record its reader may already open.

| Path | Why |
|---|---|
| `/api/demo/sample.csv` | A fixed sample file for the import dialog. It holds no one’s records. |
| `/api/manual.pdf` | The user manual, the same for everyone signed in. It holds no one’s records (ADR-0082). |
| `/api/studio/reports/:id/revisions/:revision/export.txt` | One revision of one report its reader may already open. Audited as export_report_revision. |
| `/api/records/:table/:id/export` | One record its reader may already open, with its files; a counseling only for its Marine, its counselor and whoever may open that Marine’s records (ADR-0027 §6a). Audited as export_record. |
