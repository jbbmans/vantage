import type { AppContext } from '../context.ts';
import { listSchedules } from './retention.ts';
import type { Inventory, InventoryTable, PiiCategory } from '../../shared/privacyInventory.ts';

export interface TableDeclaration {
  purpose: string;
  authority: string;
  /** Who can read it inside the app. */
  access: string;
  /** Column name → what kind of personal information it is. */
  columns: Record<string, PiiCategory>;
}

export const DECLARATIONS: Record<string, TableDeclaration> = {
  users: {
    purpose: 'Identifies the account holder and carries the service details their record is reported under.',
    authority: '10 U.S.C. 5013; DoDI 1336.05 (evaluation reporting); collected under the instance Privacy Act statement.',
    access: 'The person. A unit leader sees name, rank and billet for their own unit. The owner sees accounts but never private record contents.',
    columns: {
      id: 'identifier', username: 'identifier', email: 'contact', edipi: 'identifier',
      first_name: 'identifier', last_name: 'identifier', middle_initial: 'identifier',
      rank_id: 'employment', mos: 'employment', eas: 'employment',
      password_hash: 'authentication', totp_secret: 'authentication', totp_enabled: 'authentication', totp_pending: 'authentication', totp_last_step: 'authentication',
      is_operator: 'employment', active: 'employment', must_change_password: 'authentication',
      identity_source: 'employment', identity_synced_at: 'employment', demo_workspace_id: 'technical',
      prefs: 'none', digest_last_sent_at: 'technical', last_login_at: 'technical', timezone: 'none',
      failed_sign_ins: 'authentication', locked_until: 'authentication', oidc_issuer: 'authentication', oidc_subject: 'identifier',
      edipi_verified_at: 'authentication',
      // Typed by the person for their counseling worksheets (ADR-0033); never a sign-in credential.
      form_edipi: 'identifier', form_edipi_at: 'technical',
      // How many security transitions the account has been through, so a proof checked across one opens nothing (ADR-0035).
      auth_epoch: 'authentication',
      created_at: 'technical', updated_at: 'technical',
    },
  },
  personnel_roster: {
    purpose: 'The authoritative service record as an upstream personnel system states it, so the app does not keep its own divergent copy.',
    authority: 'Mirrored from the source system of record under its own authority; retained here only while the person is assigned.',
    access: 'Administrators. A person sees their own row through their profile.',
    columns: {
      edipi: 'identifier', last_name: 'identifier', first_name: 'identifier', middle_initial: 'identifier',
      rank_id: 'employment', mos: 'employment', eas: 'employment', unit_code: 'employment', billet: 'employment',
      status: 'employment', source: 'technical', row_hash: 'technical', synced_at: 'technical',
      created_at: 'technical', updated_at: 'technical', org_id: 'employment', removed_units: 'employment',
    },
  },
  activities: {
    purpose: 'What the person did, quantified, so their evaluation input is built from a dated record rather than recollection.',
    authority: 'Voluntarily recorded by the person about their own work.',
    access: 'The person. Shared entries are visible to their unit only when the person marks them shared.',
    columns: {
      id: 'technical', user_id: 'identifier', unit_id: 'employment', date: 'performance', end_date: 'performance', start_time: 'performance',
      end_time: 'performance', ongoing: 'performance', title: 'performance', category: 'performance', eval_area: 'performance', quantity: 'performance', unit_label: 'performance',
      dollar_amount: 'performance', dollar_type: 'performance', result: 'performance', organization: 'employment',
      system: 'none', project_id: 'technical', status: 'performance', notes: 'performance', evidence_links: 'performance',
      visibility: 'none', fingerprint: 'technical', kind_confirmed_at: 'technical', frozen_at: 'technical', deleted_at: 'technical',
      created_at: 'technical', updated_at: 'technical', version: 'technical',
    },
  },
  counselings: {
    purpose: 'Counseling given or received, including acknowledgement, so the conversation has a dated record both sides can see. A counseling a leader writes is drafted, may be shared with its Marine to review, and is finalized; afterwards it changes only by an amendment that keeps what it replaced (ADR-0027).',
    authority: 'Recorded under the counseling policy the unit operates by. Directly about a named person and treated as the most sensitive record here. Its worksheet follows NAVMC 2795 (USMC User’s Guide to Counseling), which keeps counseling documentation between the senior and the junior.',
    access: 'The subject and the counselor. A draft is its counselor’s alone, and one shared for review its counselor’s and its Marine’s. Private counselings are never readable by other leaders or by the owner through the app.',
    columns: {
      id: 'technical', user_id: 'identifier', unit_id: 'employment', counselor_id: 'identifier',
      date: 'performance', type: 'performance', counselor_name: 'identifier', summary: 'performance',
      strengths: 'performance', improvements: 'performance', goals_set: 'performance', follow_up_date: 'performance',
      acknowledged_at: 'performance', visibility: 'none', frozen_at: 'technical', deleted_at: 'technical',
      created_at: 'technical', updated_at: 'technical', version: 'technical',
      stage: 'performance', revision: 'technical', finalized_at: 'technical', finalized_by: 'identifier', particulars: 'identifier',
    },
  },
  work_events: {
    purpose: 'The attributed history of one piece of work: who claimed, researched, decided, submitted, verified or handed it on, when, and on what reference.',
    authority: 'Operational work records of the unit that owns the work item. Append-only.',
    access: 'People who can read the work item. A person keeps seeing the entries they authored.',
    columns: {
      id: 'technical', work_item_id: 'technical', unit_id: 'employment', actor_id: 'identifier', kind: 'performance', step: 'performance',
      subject_id: 'identifier', body: 'performance', supersedes_id: 'technical', correlation_id: 'technical', idempotency_key: 'technical',
      occurred_at: 'performance', created_at: 'technical',
    },
  },
  record_drafts: {
    purpose: 'A private accomplishment draft a person prepares from facts they recorded, before deciding whether to use it.',
    authority: 'Voluntarily prepared by the person about their own work.',
    access: 'The person only. No leader, reviewer or operator route reads it.',
    columns: {
      id: 'technical', user_id: 'identifier', work_item_id: 'technical', title: 'performance', facts: 'performance', wording: 'performance',
      wording_source: 'technical', activity_id: 'technical', version: 'technical', deleted_at: 'technical', created_at: 'technical', updated_at: 'technical',
    },
  },
  form_drafts: {
    purpose: 'A form a person saved to finish later: a goal, an award (their own, or one they would recommend a Marine for), a training entry, a task, or a change to a Marine’s assignment (ADR-0030).',
    authority: 'Prepared by the person; one about a Marine only by someone who may act for that Marine in that unit, checked when it is saved.',
    access: 'Its author only. No leader, reviewer, Marine or operator route reads it. Removed when sent, discarded, or 90 days after it was last saved; a legal hold keeps it, hidden from its author, until released.',
    columns: {
      id: 'technical', user_id: 'identifier', kind: 'technical', subject_id: 'identifier', subject_label: 'identifier', unit_id: 'employment',
      title: 'performance', payload: 'performance', version: 'technical', deleted_at: 'technical', created_at: 'technical', updated_at: 'technical',
    },
  },
  record_lineage: {
    purpose: 'Where an entry was moved between activities, awards and training, by whom, and what it said before, so the move can be traced and undone.',
    authority: 'Voluntarily recorded by the person about their own entries; kept with the entry it describes.',
    access: 'Readers of the entry see that it moved. What it said before is its owner’s only.',
    columns: {
      id: 'technical', user_id: 'identifier', unit_id: 'employment', from_table: 'technical', from_id: 'technical', to_table: 'technical', to_id: 'technical',
      snapshot: 'performance', method: 'technical', reason: 'performance', moved_by: 'identifier', at: 'technical', kept_for_hold_at: 'technical',
    },
  },
  career_steps: {
    purpose: 'A person’s own development plan: next steps, where the guidance came from, and whether it was checked.',
    authority: 'Voluntarily recorded by the person.',
    access: 'The person only.',
    columns: {
      id: 'technical', user_id: 'identifier', title: 'employment', category: 'employment', status: 'employment', due_date: 'employment',
      notes: 'employment', source_label: 'none', source_url: 'none', source_checked_on: 'technical', version: 'technical',
      deleted_at: 'technical', created_at: 'technical', updated_at: 'technical',
    },
  },
  fitness_reports: {
    purpose: 'The fitness reports a Marine received, as they copy them off their Master Brief Sheet, so they see each report’s average, its place in the reporting senior’s profile and its relative value, and project the next.',
    authority: 'Voluntarily recorded by the person about their own reports.',
    access: 'The person. A leader with member detail for their unit sees only the reports the person shares, and each look is recorded. Never listed, ranked or compared across Marines.',
    columns: {
      id: 'technical', user_id: 'identifier', period_from: 'employment', period_to: 'employment', occasion: 'employment', report_type: 'employment',
      grade: 'employment', rs_label: 'identifier', marks: 'performance', rpt_avg: 'performance', rs_avg: 'performance', rs_high: 'performance',
      reports_at_processing: 'performance', reports_cumulative: 'performance', rv_at_processing: 'performance', cum_rv_printed: 'performance',
      shared: 'technical', version: 'technical', deleted_at: 'technical', created_at: 'technical', updated_at: 'technical',
    },
  },
  record_imports: {
    purpose: 'A person’s import of their own records: the file while they review it, what they chose, and what it did, so it can be undone.',
    authority: 'Voluntarily provided by the person about their own record.',
    access: 'The person only. The file’s bytes go when it is imported, cancelled or a day old. What its rows said, and what the person typed and chose for them, go then too. The import keeps the file’s name and, once it has gone in, whose export it was, its counts, its sheets, its notes, the choices made for the whole file, what it did, and the profile fields the file held, each with what the profile said then. One finished before its rows were left out keeps them until one of the person’s records is anonymized or destroyed.',
    columns: {
      id: 'technical', user_id: 'identifier', status: 'technical', source_kind: 'technical', filename: 'none', size_bytes: 'technical', sha256: 'technical',
      content: 'performance', plan: 'performance', review: 'performance', results: 'technical',
      created_at: 'technical', updated_at: 'technical', committed_at: 'technical', undone_at: 'technical',
    },
  },
  record_import_origins: {
    purpose: 'Which records, files and profile fields an import wrote, from where in the file, and what an updated one said before, for the record’s page and the undo.',
    authority: 'Voluntarily provided by the person about their own record; kept with the records it describes.',
    access: 'Readers of a record see that it was imported. What it said before is its owner’s only.',
    columns: {
      id: 'technical', import_id: 'technical', user_id: 'identifier', record_table: 'technical', record_id: 'technical', action: 'technical',
      source_id: 'technical', source_ref: 'none', author: 'identifier', before: 'performance', version_after: 'technical', created_at: 'technical',
    },
  },
  career_profiles: {
    purpose: 'A person’s stated military goal and civilian interests, to organise their own next steps.',
    authority: 'Voluntarily recorded by the person.',
    access: 'The person only.',
    columns: { user_id: 'identifier', military_goal: 'employment', civilian_interests: 'employment', updated_at: 'technical' },
  },
  audit_log: {
    purpose: 'Who did what, so access to somebody else’s record can be answered for. Hash-chained so an entry cannot be removed without detection.',
    authority: 'Security and accountability logging. Required to demonstrate the access controls work.',
    access: 'A Unit Instance’s entries: its Lead Unit Managers, Unit Managers, Records Officers and Unit Auditors. The service’s own: Lead Vantage Administrators, Vantage Administrators and Vantage Auditors. One unit’s, without addresses: anyone whose unit role lets them view its access log, and Vantage staff while the Unit Instance grants them access. A person sees the entries where somebody else acted on their record, without addresses. They also see those they wrote themselves and those on their account nobody did, without addresses or anyone’s ids. A unit’s access log and the trails can be narrowed to one person, inside what they already show.',
    columns: {
      id: 'technical', seq: 'technical', actor_id: 'identifier', action: 'none', entity: 'none', entity_id: 'technical',
      subject_id: 'identifier', unit_id: 'employment', detail: 'technical', ip: 'technical', at: 'technical',
      prev_hash: 'technical', entry_hash: 'technical', org_id: 'employment', category: 'none',
    },
  },
  sessions: {
    purpose: 'Signed-in devices, so a person can see and end them.',
    authority: 'Necessary to operate authenticated access.',
    access: 'The person, for their own sessions.',
    columns: {
      id: 'authentication', user_id: 'identifier', ip: 'technical', user_agent: 'technical',
      method: 'technical', sudo_until: 'technical', created_at: 'technical', last_used_at: 'technical',
      expires_at: 'technical', absolute_expires_at: 'technical',
      // The account's authentication epoch the session was opened under (ADR-0035).
      auth_epoch: 'authentication',
    },
  },
  retention_schedules: {
    purpose: 'How long each kind of record is kept and what happens then, with the authority it is kept under.',
    authority: 'Records management. The schedule itself is the instrument, so it is retained as long as the records it governs.',
    access: 'The Unit Instance’s Lead Unit Managers and Records Officers.',
    columns: {
      id: 'technical', record_type: 'none', retain_days: 'none', disposition: 'none', authority: 'none',
      notes: 'none', enabled: 'none', created_at: 'technical', updated_at: 'technical', org_id: 'technical',
    },
  },
  legal_holds: {
    purpose: 'Which records are frozen against disposition, why, and who froze them.',
    authority: 'Preservation obligation. A hold naming a person is about that person, so it is treated as identifying.',
    access: 'The Unit Instance’s Lead Unit Managers and Records Officers, for its own holds and those on the whole service. Lead Vantage Administrators, for those on the whole service. Everyone else who holds a role in the Unit Instance’s console sees only how many are open.',
    columns: {
      id: 'technical', scope: 'none', subject_id: 'identifier', record_type: 'none', reason: 'employment',
      placed_by: 'identifier', placed_at: 'technical', released_by: 'identifier', released_at: 'technical', org_id: 'technical',
    },
  },
  disposition_runs: {
    purpose: 'What disposition did on each run, which is the evidence that retention was applied as written.',
    authority: 'Records management accountability.',
    access: 'The Unit Instance’s Lead Unit Managers and Records Officers. Everyone else who holds a role in its console, and Vantage staff, see only when the last one ran.',
    columns: {
      id: 'technical', actor_id: 'identifier', dry_run: 'none', record_type: 'none', disposition: 'none',
      eligible: 'none', acted: 'none', held: 'none', detail: 'technical', at: 'technical', org_id: 'technical',
    },
  },
  personnel_sync_runs: {
    purpose: 'Every applied roster sync and what it changed, so a person can be told why their record changed under them.',
    authority: 'Records management accountability for the personnel feed.',
    access: 'The Unit Instance’s Lead Unit Managers and Unit Managers. Everyone else who holds a role in its console sees the last one’s source, time and counts; Vantage staff see only when it ran.',
    columns: {
      id: 'technical', source: 'technical', actor_id: 'identifier', dry_run: 'none', rows_seen: 'none',
      created: 'none', updated: 'none', separated: 'none', conflicts: 'none', detail: 'technical', at: 'technical', org_id: 'technical',
    },
  },
  meta: {
    purpose: 'Instance settings and markers: schema version, runtime switches, first-boot jobs.',
    authority: 'Necessary to operate the instance.',
    access: 'The owner, through the console.',
    columns: { key: 'none', value: 'none' },
  },
  ranks: {
    purpose: 'The reference list of grades and ranks the app offers.',
    authority: 'Reference data; not about any person.',
    access: 'Everyone signed in.',
    columns: { id: 'none', grade: 'none', abbr: 'none', name: 'none', tier: 'none', sort: 'none' },
  },
  readiness: {
    purpose: 'Readiness facts a person keeps about themselves (PFT, CFT, rifle, MCMAP, PME, education, the JEPES lines MOL shows) to see where they stand and estimate their JEPES score.',
    authority: 'Voluntarily recorded by the person.',
    access: 'The person. A leader with member detail for their unit sees it on the member page.',
    columns: {
      user_id: 'identifier', pft_score: 'performance', cft_score: 'performance', rifle_qual: 'performance', mcmap_belt: 'performance',
      ceus: 'employment', college_credits: 'employment', degree: 'employment', pme_complete: 'employment', cmd_character: 'performance',
      cmd_mos: 'performance', cmd_leadership: 'performance', fitrep_period_end: 'employment', updated_at: 'technical',
      rifle_score: 'performance', rifle_destroys: 'performance', rifle_drills: 'performance', mcmap_instructor: 'performance', associate_degrees: 'employment', courses_in_service: 'employment',
      courses_in_grade: 'employment', mos_qual_points: 'performance', bonus_di_school: 'employment', bonus_recruiter_school: 'employment',
      bonus_msg_school: 'employment', bonus_combat_instructor: 'employment', bonus_security_forces: 'employment',
      bonus_reserve_affiliation: 'employment', recruiting_referrals: 'employment',
    },
  },
  passkeys: {
    purpose: 'Registered passkeys, so a person can sign in without a password and see or remove their devices.',
    authority: 'Necessary to operate authenticated access.',
    access: 'The person, for their own passkeys.',
    columns: {
      id: 'authentication', user_id: 'identifier', public_key: 'authentication', counter: 'authentication', transports: 'technical',
      device_type: 'technical', backed_up: 'technical', name: 'technical', created_at: 'technical', last_used_at: 'technical',
    },
  },
  recovery_codes: {
    purpose: 'One-time recovery codes for a person who loses their authenticator. Stored only as hashes.',
    authority: 'Necessary to operate authenticated access.',
    access: 'Nobody reads them; a code is only checked against its hash.',
    columns: { id: 'technical', user_id: 'identifier', code_hash: 'authentication', used_at: 'technical' },
  },
  passkey_challenges: {
    purpose: 'Single-use WebAuthn challenges that expire after five minutes and are consumed before verification or removed by cleanup.',
    authority: 'Necessary to verify passkey authentication and registration.',
    access: 'Server only. Excluded from portable archives and personal exports; expired entries are pruned.',
    columns: { key_hash: 'authentication', kind: 'none', challenge: 'authentication', user_id: 'identifier', expires_at: 'technical', created_at: 'technical' },
  },
  tokens: {
    purpose: 'Single-use links: password reset, invitations, email confirmation. Stored only as hashes, and expired.',
    authority: 'Necessary to operate account recovery and enrolment.',
    access: 'Nobody reads them; a presented token is checked against its hash.',
    columns: {
      id: 'technical', kind: 'none', token_hash: 'authentication', user_id: 'identifier', email: 'contact', payload: 'technical',
      expires_at: 'technical', used_at: 'technical', created_by: 'identifier', created_at: 'technical',
    },
  },
  units: {
    purpose: 'The organisations work and records belong to, and their chain.',
    authority: 'Organisational structure; not about a person except for the owner reference.',
    access: 'Members of the unit and its parents; the owner.',
    columns: {
      id: 'technical', code: 'employment', name: 'employment', short_name: 'employment', echelon: 'employment', location: 'employment',
      parent_id: 'technical', owner_user_id: 'identifier', active: 'none', created_at: 'technical', org_id: 'technical',
    },
  },
  organizations: {
    purpose: 'The Unit Instances (commands) on the service: each one’s name, status and the unit at the top of its tree.',
    authority: 'Organizational structure of the central service (ADR-0006).',
    access: 'Its Unit Managers; Vantage staff see the name, status and counts, never its records.',
    columns: {
      id: 'technical', slug: 'employment', name: 'employment', short_name: 'employment', status: 'none', root_unit_id: 'technical',
      settings: 'none', created_by: 'identifier', suspended_reason: 'none', suspended_at: 'technical', created_at: 'technical', updated_at: 'technical',
    },
  },
  platform_roles: {
    purpose: 'Which accounts are Vantage staff, and in what role.',
    authority: 'Access control for operating the service; every grant and removal is audited.',
    access: 'Lead Vantage Administrators; a person sees their own.',
    columns: { user_id: 'identifier', role: 'employment', granted_by: 'identifier', created_at: 'technical' },
  },
  unit_billets: {
    purpose: 'The billets a Unit Instance staffs, so a member’s billet is chosen from its list and an empty one shows as vacant.',
    authority: 'Organisational structure; kept by the Unit Instance’s Unit Managers, every change audited.',
    access: 'The Unit Instance’s Unit Managers and its other role holders. Not about a person: who holds a billet is on their membership.',
    columns: { id: 'technical', org_id: 'technical', unit_id: 'none', title: 'none', code: 'none', description: 'none', active: 'none', created_by: 'identifier', created_at: 'technical', updated_at: 'technical' },
  },
  duty_types: {
    purpose: 'The kinds of duty a Unit Instance stands, which its duty records name.',
    authority: 'Unit administration; kept by the Unit Instance’s Unit Managers, every change audited.',
    access: 'The Unit Instance’s Unit Managers and its other role holders. Not about a person.',
    columns: { id: 'technical', org_id: 'technical', code: 'none', name: 'none', description: 'none', active: 'none', created_by: 'identifier', created_at: 'technical', updated_at: 'technical' },
  },
  duty_scoring_policies: {
    purpose: 'How a Unit Instance scores each kind of duty, as versions with the day each takes effect, so duty is scored under the policy of its day.',
    authority: 'Unit administration (ADR-0012, ADR-0023); published by the Unit Instance’s Unit Managers, never changed after, every version audited. A duty keeps the version it was scored under.',
    access: 'The Unit Instance’s Unit Managers and its other role holders. Not about a person.',
    columns: { id: 'technical', org_id: 'technical', version: 'technical', effective_from: 'technical', policy: 'none', note: 'none', created_by: 'identifier', created_at: 'technical', withdrawn_at: 'technical', withdrawn_by: 'identifier' },
  },
  training_requirements: {
    purpose: 'The training a Unit Instance requires of its Marines, and how often it recurs.',
    authority: 'Unit training management; kept by the Unit Instance’s Unit Managers, every change audited.',
    access: 'The Unit Instance’s Unit Managers and its other role holders. Not about a person: nobody’s training record is in it.',
    columns: { id: 'technical', org_id: 'technical', unit_id: 'none', title: 'none', type: 'none', course_code: 'none', interval_months: 'none', description: 'none', active: 'none', created_by: 'identifier', created_at: 'technical', updated_at: 'technical' },
  },
  org_roles: {
    purpose: 'Who owns, administers, keeps the records of, or audits each Unit Instance, and until when.',
    authority: 'Access control within a Unit Instance; every grant and removal is audited.',
    access: 'The Unit Instance’s Lead Unit Managers; a person sees their own.',
    columns: { org_id: 'technical', user_id: 'identifier', role: 'employment', granted_by: 'identifier', expires_at: 'technical', created_at: 'technical' },
  },
  access_grants: {
    purpose: 'Each request by Vantage staff to read a Unit Instance’s data: why, for how long, who decided and when it ended.',
    authority: 'Accountability for support access; kept as the evidence that staff saw only what a Unit Instance approved.',
    access: 'The Unit Instance’s Lead Unit Managers; Lead Vantage Administrators and Vantage Auditors.',
    columns: {
      id: 'technical', org_id: 'technical', staff_user_id: 'identifier', reason: 'technical', minutes: 'none', status: 'none',
      requested_at: 'technical', decided_by: 'identifier', decided_at: 'technical', decision_note: 'technical', starts_at: 'technical',
      expires_at: 'technical', ended_at: 'technical', ended_by: 'identifier',
    },
  },
  instance_feature_flags: {
    purpose: 'Features a Vantage Administrator turned off for one Unit Instance, why, by whom and when.',
    authority: 'Enterprise administration of the service (ADR-0014); every change audited in the platform trail and the Unit Instance’s.',
    access: 'Vantage staff; the Unit Instance’s Unit Managers see what is turned off for it and why.',
    columns: { org_id: 'technical', flag: 'none', reason: 'technical', set_by: 'identifier', set_at: 'technical' },
  },
  credential_approvals: {
    purpose: 'Each request by Vantage support to change how an account with authority signs in, and the second staff member who approved or denied it.',
    authority: 'Two-person control over credential changes to privileged accounts; kept as the evidence of who asked, who approved and when it was used.',
    access: 'Vantage staff who support accounts. Every step is also in the audit trail.',
    columns: {
      id: 'technical', target_user_id: 'identifier', action: 'none', edipi: 'identifier', reason: 'technical', requested_by: 'identifier',
      requested_at: 'technical', status: 'none', decided_by: 'identifier', decided_at: 'technical', decision_note: 'technical',
      used_at: 'technical', expires_at: 'technical',
    },
  },
  unit_members: {
    purpose: 'Who belongs to which unit, in what billet, and who enrolled them. Access to shared work follows this table and nothing else.',
    authority: 'Organisational assignment.',
    access: 'Members of the unit see the roster; leaders manage it.',
    columns: {
      user_id: 'identifier', unit_id: 'employment', is_primary: 'employment', billet: 'employment', joined_at: 'employment', invited_by: 'identifier',
      billet_id: 'employment', assignment_start: 'employment', assignment_end: 'employment',
    },
  },
  unit_membership_periods: {
    purpose: 'Which units a person belonged to, in what billet and from when to when, and why each stretch began and ended. The account stays the same person throughout.',
    authority: 'Organisational assignment history; the evidence for who could see a unit’s shared work at a given time.',
    access: 'The person sees all of theirs. A leader sees the periods in units of their own Unit Instance they can open, and its managers its whole part; never another instance’s.',
    columns: {
      id: 'technical', user_id: 'identifier', unit_id: 'employment', billet: 'employment', is_primary: 'employment',
      started_at: 'employment', ended_at: 'employment', start_reason: 'employment', end_reason: 'employment',
      started_by: 'identifier', ended_by: 'identifier',
    },
  },
  personnel_records: {
    purpose: 'Who supervises a Marine in a Unit Instance and the day they checked in (ADR-0017). Information only: a supervisor holds no permission by it.',
    authority: 'Organisational assignment; kept by those who manage the Marine’s membership, every change audited and in the personnel history.',
    access: 'The Marine. Anyone who sees them on a unit roster in that Unit Instance; Unit Managers of it. Never another instance.',
    columns: { org_id: 'technical', user_id: 'identifier', supervisor_id: 'identifier', checked_in_on: 'employment', updated_at: 'technical', updated_by: 'identifier' },
  },
  personnel_responsibilities: {
    purpose: 'Functional responsibilities a Marine holds besides their billet, such as Unit Voting Officer, from when to when and who assigned them (ADR-0017).',
    authority: 'Organisational assignment; ended rather than deleted, so the record keeps who held what.',
    access: 'The Marine. Anyone who sees them on a unit roster in that Unit Instance sees those held now; those who manage them, and the Marine, see ended ones too.',
    columns: {
      id: 'technical', org_id: 'technical', user_id: 'identifier', unit_id: 'employment', title: 'employment', starts_on: 'employment', ends_on: 'employment',
      assigned_by: 'identifier', created_at: 'technical', ended_at: 'employment', ended_by: 'identifier', end_reason: 'employment',
    },
  },
  personnel_events: {
    purpose: 'The history of a Marine’s personnel facts: rank, MOS, EAS and account status, and supervisor, check-in and assignment dates in each Unit Instance, with who changed each, how and why (ADR-0017).',
    authority: 'Organisational assignment history; written by database triggers so every path that changes a fact leaves it.',
    access: 'The Marine sees all of theirs. Those who manage them or open their records see their Unit Instance’s part, and changes to the person since the Marine joined it, without naming who made one elsewhere.',
    columns: {
      id: 'technical', user_id: 'identifier', org_id: 'technical', unit_id: 'employment', field: 'none', from_value: 'employment', to_value: 'employment',
      source: 'none', reason: 'employment', actor_id: 'identifier', batch_id: 'technical', at: 'technical',
    },
  },
  roles: {
    purpose: 'The roles a unit defines and the permissions each carries.',
    authority: 'Access control configuration; not about a person.',
    access: 'Leaders of the unit.',
    columns: {
      id: 'technical', unit_id: 'employment', key: 'none', name: 'none', description: 'none', color: 'none', position: 'none',
      permissions: 'none', is_default: 'none', is_system: 'none', created_at: 'technical',
    },
  },
  member_roles: {
    purpose: 'Which role each member holds in a unit, and who granted it.',
    authority: 'Access control; changes are audited.',
    access: 'Leaders of the unit; the person sees their own.',
    columns: { user_id: 'identifier', role_id: 'employment', unit_id: 'employment', granted_by: 'identifier', created_at: 'technical', expires_at: 'technical' },
  },
  projects: {
    purpose: 'Longer efforts a person or unit tracks, with the work and entries filed under them.',
    authority: 'Operational work records.',
    access: 'The author; the unit when marked shared.',
    columns: {
      id: 'technical', user_id: 'identifier', unit_id: 'employment', visibility: 'none', name: 'performance', description: 'performance',
      status: 'performance', priority: 'none', progress: 'performance', start_date: 'performance', target_date: 'performance',
      organization: 'employment', version: 'technical', frozen_at: 'technical', deleted_at: 'technical', created_at: 'technical', updated_at: 'technical',
    },
  },
  tasks: {
    purpose: 'Things to do, by whom, by when.',
    authority: 'Operational work records.',
    access: 'The author and the assignee; the unit when marked shared.',
    columns: {
      id: 'technical', user_id: 'identifier', assignee_id: 'identifier', unit_id: 'employment', visibility: 'none', project_id: 'technical',
      title: 'performance', notes: 'performance', status: 'performance', priority: 'none', due_date: 'performance',
      version: 'technical', frozen_at: 'technical', deleted_at: 'technical', created_at: 'technical', updated_at: 'technical',
    },
  },
  goals: {
    purpose: 'Targets a person or leader sets, measured from recorded outcomes.',
    authority: 'Voluntarily set by the person, or assigned by a leader for their unit.',
    access: 'The author and the assignee; the unit when marked shared.',
    columns: {
      id: 'technical', user_id: 'identifier', assignee_id: 'identifier', unit_id: 'employment', visibility: 'none', title: 'performance',
      description: 'performance', type: 'none', category: 'none', metric: 'none', current_value: 'performance', target_value: 'performance',
      unit_label: 'none', status: 'performance', period_start: 'none', period_end: 'none', version: 'technical', frozen_at: 'technical',
      deleted_at: 'technical', created_at: 'technical', updated_at: 'technical', metric_id: 'none', direction: 'none',
      baseline_value: 'performance', aggregation: 'none', filters: 'none', measure_scope: 'none', completed_at: 'performance',
    },
  },
  trainings: {
    purpose: 'Training a person completed, with hours and provider.',
    authority: 'Voluntarily recorded by the person about their own training.',
    access: 'The person; the unit when marked shared.',
    columns: {
      id: 'technical', user_id: 'identifier', unit_id: 'employment', visibility: 'none', date: 'employment', end_date: 'employment', start_time: 'employment',
      end_time: 'employment', ongoing: 'employment', title: 'employment', type: 'employment',
      hours: 'employment', provider: 'employment', status: 'employment', notes: 'employment', version: 'technical', frozen_at: 'technical',
      deleted_at: 'technical', created_at: 'technical', updated_at: 'technical',
      // The course it was, and which of its values an approved catalog verified, against which entry and when (ADR-0029).
      course_code: 'employment', ceus: 'employment', course_entry_id: 'technical', course_verified: 'technical', course_verified_at: 'technical',
    },
  },
  awards: {
    purpose: 'Awards recommended, approved or presented, and their citations.',
    authority: 'Recorded under the awards program the unit operates by.',
    access: 'The person; the unit when marked shared.',
    columns: {
      id: 'technical', user_id: 'identifier', unit_id: 'employment', visibility: 'none', period_start: 'performance', date: 'performance', name: 'performance', type: 'performance',
      status: 'performance', recommending_official: 'identifier', approving_authority: 'identifier', citation: 'performance', notes: 'performance',
      submitted_at: 'performance', approved_at: 'performance', presented_at: 'performance', recorded_by: 'identifier', version: 'technical', frozen_at: 'technical',
      deleted_at: 'technical', created_at: 'technical', updated_at: 'technical',
    },
  },
  duties: {
    purpose: 'Duty a Marine stood (ADR-0023): its type, unit, place, start and end, what it ran to, what was claimed for it, who recorded it, where it stands with its reviewers, the points it was scored under the Unit Instance’s scoring version, and the points it was approved for and who set them apart from the scoring, when and why (ADR-0024).',
    authority: 'Unit duty administration; recorded by the Marine or a leader who counsels them in the unit, every change audited. Points come from the Unit Instance’s published scoring versions.',
    access: 'The Marine; those who read shared records in the unit it was stood for, who are also the only ones who may review it. Always a unit record, never a private note.',
    columns: {
      id: 'technical', user_id: 'identifier', unit_id: 'employment', visibility: 'none', duty_type_id: 'employment', title: 'employment', location: 'employment',
      date: 'employment', start_time: 'employment', end_date: 'employment', end_time: 'employment', hours: 'employment', days: 'employment',
      overnight: 'employment', multi_day: 'employment', conditions: 'employment', notes: 'performance',
      recorded_by: 'identifier', submitted_at: 'technical', approval_status: 'performance', reviewed_by: 'identifier', reviewed_at: 'technical',
      review_reason: 'performance', approved_points: 'performance', scoring_policy_id: 'technical', scoring_version: 'technical',
      calculated_points: 'performance', scoring_basis: 'performance',
      points_override_reason: 'performance', points_overridden_by: 'identifier', points_overridden_at: 'technical',
      version: 'technical', frozen_at: 'technical', deleted_at: 'technical', created_at: 'technical', updated_at: 'technical',
    },
  },
  duty_reviews: {
    purpose: 'A duty’s review history (ADR-0024): each approval, return, rejection, reopening, resubmission and change to its approved points, with who did it, when, the reason given, and the points the scoring gave and the points that counted.',
    authority: 'Unit duty administration; written by the reviewer’s or the Marine’s own action with the change it records, and kept as written. Every one is also in the audit trail.',
    access: 'Whoever may read the duty: its Marine, and those who read shared records in its unit. Its reasons are redacted when a retention schedule anonymizes the duty, and it is destroyed with the duty.',
    columns: {
      id: 'technical', duty_id: 'technical', unit_id: 'employment', actor_id: 'identifier', event: 'performance', from_status: 'performance', to_status: 'performance',
      reason: 'performance', calculated_points: 'performance', approved_points: 'performance', scoring_version: 'technical', override: 'performance',
      by_owner: 'technical', created_at: 'technical',
    },
  },
  counseling_revisions: {
    purpose: 'A counseling’s amendment history (ADR-0027): what a final counseling said before each amendment, with who amended it, when, why, which fields changed, and whether its Marine had acknowledged the text replaced.',
    authority: 'The counseling it belongs to; written with the amendment it records and kept as written. Every amendment is also in the audit trail, by the names of the fields it changed.',
    access: 'Whoever may read the counseling. Its words and reasons are redacted when a retention schedule anonymizes the counseling, and it is destroyed with the counseling.',
    columns: {
      id: 'technical', counseling_id: 'technical', unit_id: 'employment', revision: 'technical', content: 'performance', finalized_at: 'technical',
      acknowledged_at: 'performance', amended_by: 'identifier', reason: 'performance', changed: 'technical', created_at: 'technical',
    },
  },
  attachments: {
    purpose: 'Files attached to a record as its evidence: for a training, its certificate, transcript, completion or qualification document, or roster. Each says what it is and what it shows, and is stored with a hash so a changed file is detectable.',
    authority: 'Evidence for the record it hangs on; inherits that record’s authority.',
    access: 'Whoever can read the record it is attached to. Whoever may edit that record adds, describes and removes its files.',
    columns: {
      id: 'technical', record_table: 'none', record_id: 'technical', uploaded_by: 'identifier', unit_id: 'employment', original_name: 'performance',
      mime_type: 'technical', size_bytes: 'technical', sha256: 'technical', content: 'performance', created_at: 'technical', deleted_at: 'technical',
      kind: 'performance', description: 'performance', scan_status: 'technical',
    },
  },
  notifications: {
    purpose: 'Notices to a person about requests, decisions and changes on records and work they are part of (ADR-0031). A notice names the event, who acted and the record; never what anybody wrote. Kept 180 days unless a hold keeps it.',
    authority: 'Necessary to operate the product.',
    access: 'The person, and only while they may still open the record a notice is about.',
    columns: {
      id: 'technical', user_id: 'identifier', kind: 'none', title: 'performance', message: 'performance', action_url: 'technical',
      dedupe_key: 'technical', read_at: 'technical', created_at: 'technical',
      org_id: 'employment', entity: 'none', entity_id: 'technical', actor_id: 'identifier', count: 'none',
    },
  },
  team_messages: {
    purpose: 'A leader’s message to a unit and every team beneath it, kept as it was sent so the Marines it went to can read it in Vantage (ADR-0049). Kept 180 days unless a legal hold keeps it.',
    authority: 'Command communication to members of the unit; necessary to operate the product.',
    access: 'Its sender and the Marines it went to, while each is a member of its Unit Instance.',
    columns: {
      id: 'technical', org_id: 'employment', unit_id: 'employment', sender_id: 'identifier', sender_name: 'identifier', unit_label: 'employment',
      unit_name: 'employment', subject: 'performance', body: 'performance', marking: 'none', files_confirmed_at: 'technical', created_at: 'technical',
    },
  },
  team_message_recipients: {
    purpose: 'Who a team message went to, captured when it was sent, and how each was reached: by email or in Vantage only.',
    authority: 'Necessary to operate the product.',
    access: 'The sender, as counts; each Marine, for their own.',
    columns: { message_id: 'technical', user_id: 'identifier', org_id: 'employment', delivery: 'technical', email_log_id: 'technical' },
  },
  team_message_files: {
    purpose: 'Files a team message carried as email attachments, kept with their name, type, size, SHA-256 and the clean verdict they were sent under.',
    authority: 'Command communication to members of the unit; necessary to operate the product.',
    access: 'Whoever may open the message.',
    columns: {
      id: 'technical', message_id: 'technical', org_id: 'employment', position: 'none', original_name: 'performance', mime_type: 'technical',
      size_bytes: 'technical', sha256: 'technical', scan_status: 'technical', scanner: 'technical', content: 'performance', created_at: 'technical',
    },
  },
  setting_changes: {
    purpose: 'What each setting held before and after a change from either console, who made it and when, and who approved it when a second Vantage Administrator had to (ADR-0053).',
    authority: 'Accountability for how the service and each Unit Instance are configured; kept beside the audit trail.',
    access: 'Vantage staff, for the service’s settings; a Unit Instance’s Unit Managers and Vantage Auditors of it, for its own.',
    columns: {
      id: 'technical', scope: 'none', org_id: 'technical', setting: 'none', item_id: 'technical', before_value: 'none', after_value: 'none',
      actor_id: 'identifier', approval_id: 'technical', approved_by: 'identifier', at: 'technical',
    },
  },
  demo_instances: {
    purpose: 'Which Unit Instances are demonstrations of invented people, work and records, who made each, and the fresh copy that took one’s place (ADR-0076).',
    authority: 'Showing Vantage to people without any real record: the instance is marked so its people and its fresh copies are managed as a demonstration.',
    access: 'Vantage Administrators who manage Unit Instances.',
    columns: { org_id: 'technical', created_by: 'identifier', created_at: 'technical', replaced_by: 'technical', replaced_at: 'technical' },
  },
  demo_people: {
    purpose: 'Who is in a demonstration instance: the invented people its data was made with, and the accounts added to see it, with the access each was given and until when (ADR-0076).',
    authority: 'Time-limited access to invented records, ended on its date or when an administrator ends it.',
    access: 'Vantage Administrators who manage Unit Instances.',
    columns: {
      org_id: 'technical', user_id: 'identifier', kind: 'none', role: 'none', leads: 'none', added_by: 'identifier', added_at: 'technical', until: 'technical', ended_at: 'technical',
    },
  },
  setting_drafts: {
    purpose: 'A change to a setting drafted in either console and not yet in force, with what the setting held when it was drafted and who drafted it (ADR-0075).',
    authority: 'Configuration changed together and on purpose: the drafts are published at once, through the same checks as a typed value, or discarded.',
    access: 'Vantage staff, for the service’s settings; a Unit Instance’s members who hold a role in its console, for its own.',
    columns: {
      id: 'technical', scope: 'none', org_id: 'technical', setting: 'none', value: 'none', base_value: 'none', drafted_by: 'identifier', drafted_at: 'technical',
    },
  },
  limit_approvals: {
    purpose: 'Each request by a Vantage Administrator to change a security-relevant operational limit, and the second one who approved or denied it (ADR-0053).',
    authority: 'Two-person control over the service’s security limits; kept as the evidence of who asked, who approved and when it was used.',
    access: 'Vantage Administrators who change settings. Every step is also in the audit trail.',
    columns: {
      id: 'technical', setting: 'none', value: 'none', reason: 'technical', requested_by: 'identifier', requested_at: 'technical', status: 'none',
      decided_by: 'identifier', decided_at: 'technical', decision_note: 'technical', used_at: 'technical', expires_at: 'technical',
    },
  },
  announcements: {
    purpose: 'Messages shown across the service, or to one Unit Instance, from a start to an end, and who posted, edited or withdrew each (ADR-0053).',
    authority: 'Necessary to operate the product: telling the people who use it what they need to know.',
    access: 'Everyone a message is for, while it shows; Vantage staff for the service’s, a Unit Instance’s Unit Managers for its own.',
    columns: {
      id: 'technical', org_id: 'technical', message: 'none', starts_at: 'technical', ends_at: 'technical', created_by: 'identifier', created_at: 'technical',
      updated_by: 'identifier', updated_at: 'technical', withdrawn_by: 'identifier', withdrawn_at: 'technical',
    },
  },
  brand_marks: {
    purpose: 'The mark uploaded for the service, shown on the sign-in page, and for each Unit Instance, shown beside its name in the app; who last changed each (ADR-0078).',
    authority: 'Necessary to operate the product: a command and the service shown as their own, in a form that can hold no script.',
    access: 'The service’s, anyone on the sign-in page. A Unit Instance’s, its members, the people who hold a role in it, and Vantage staff.',
    columns: { id: 'technical', scope: 'none', org_id: 'technical', image: 'none', width: 'none', height: 'none', sha256: 'technical', updated_by: 'identifier', updated_at: 'technical' },
  },
  welcome_messages: {
    purpose: 'What a Unit Instance says to its members on Today, and who last changed it. Each change is also in its setting history.',
    authority: 'Necessary to operate the product: a command telling its own people where to start and who to ask.',
    access: 'The Unit Instance’s members, on Today; the people who hold a role in its console. Not Vantage staff, unless the Unit Instance grants them access.',
    columns: { org_id: 'technical', message: 'none', updated_by: 'identifier', updated_at: 'technical' },
  },
  scheduled_maintenance: {
    purpose: 'Maintenance planned ahead: why, what everyone is told, when it starts and is planned to end, and who scheduled, changed or cancelled it (ADR-0053).',
    authority: 'Operation of the service (ADR-0011).',
    access: 'Vantage staff. Everyone else sees only its message and times, before and during it.',
    columns: {
      id: 'technical', reason: 'technical', message: 'none', starts_at: 'technical', ends_at: 'technical', status: 'none', created_by: 'identifier',
      created_at: 'technical', updated_by: 'identifier', updated_at: 'technical', cancelled_by: 'identifier', cancelled_at: 'technical',
      started_at: 'technical', reopened_at: 'technical',
    },
  },
  maradmins: {
    purpose: 'Public MARADMIN messages from marines.mil, kept with their text where the feed or the message’s own page gave it, and what was read from the text: its dates, the grades and MOSs it names, and what it cancels (ADR-0068).',
    authority: 'Public information, as the Marine Corps published it. A message can name its points of contact, with a phone number and an address, in their official capacity; nothing here is about a person who uses Vantage.',
    access: 'Everyone signed in.',
    columns: {
      id: 'technical', number: 'none', title: 'none', summary: 'none', url: 'none', tags: 'none', audience: 'none',
      published_at: 'none', source_hash: 'technical', fetched_at: 'technical',
      // The text is kept as published, points of contact included; what is read from it names no one.
      body: 'contact', body_source: 'technical', facts: 'none', cancelled_by: 'none', cancelled_at: 'none', text_checked_at: 'technical',
    },
  },
  maradmin_user_state: {
    purpose: 'Which MARADMINs a person has read or saved.',
    authority: 'Necessary to operate the product.',
    access: 'The person.',
    columns: { user_id: 'identifier', maradmin_id: 'technical', read_at: 'technical', saved_at: 'technical' },
  },
  job_runs: {
    purpose: 'Each run of a scheduled job: when, how long, whether it worked, the line it reported and its error, and who started it when a Vantage Administrator ran it by hand (ADR-0054). Never what a job read or wrote.',
    authority: 'Operating the service: whether its scheduled work runs. Each job keeps its newest 50 runs, and its failures and runs by hand from the last 30 days.',
    access: 'Vantage staff, on the Jobs and Database pages; who started a run by hand, for those who hold the backups or read the audit trail.',
    columns: {
      id: 'technical', job: 'none', by_hand: 'none', actor_id: 'identifier', started_at: 'technical', finished_at: 'technical', ms: 'none',
      ok: 'none', summary: 'none', error: 'technical',
    },
  },
  instance_daily_counts: {
    purpose: 'Each Unit Instance’s counts day by day for its trend graphs: members who signed in, audit trail entries, members, files kept and the room they take (ADR-0054). Counts only.',
    authority: 'Operating each Unit Instance and the service. Kept two years.',
    access: 'Vantage staff; the Unit Instance’s Unit Managers, for its own.',
    columns: { org_id: 'technical', day: 'technical', signed_in: 'none', audit_entries: 'none', members: 'none', files: 'none', bytes: 'none', counted_at: 'technical' },
  },
  service_daily_counts: {
    purpose: 'The service’s counts day by day for its trend graphs: people who signed in, audit trail entries, active accounts, active Unit Instances and the database’s size (ADR-0054). Counts only.',
    authority: 'Operating the service. Kept two years.',
    access: 'Vantage staff.',
    columns: { day: 'technical', signed_in: 'none', audit_entries: 'none', accounts: 'none', instances: 'none', database_bytes: 'none', counted_at: 'technical' },
  },
  ai_usage_daily: {
    purpose: 'How many AI requests and tokens each person used per day, to enforce budgets. Never the prompt or the answer.',
    authority: 'Operational control of a metered service.',
    access: 'The owner, as totals; the person, for their own.',
    columns: {
      day: 'technical', user_id: 'identifier', workflow: 'none', model: 'none', requests: 'none', prompt_tokens: 'none',
      completion_tokens: 'none', total_tokens: 'none', failures: 'none',
    },
  },
  email_queue: {
    purpose: 'Email a receiving server asked this instance to retry later, when it delivers mail itself. The message, which can hold a reset link, is encrypted with the instance secret and deleted once delivered or given up: after 30 minutes for a reset link, two days at most for anything else.',
    authority: 'Operational delivery of mail the instance already decided to send.',
    access: 'Nobody through the app; the delivery job alone.',
    columns: {
      id: 'technical', log_id: 'technical', to_address: 'contact', kind: 'none', payload: 'authentication', attempts: 'technical', last_error: 'technical',
      next_attempt_at: 'technical', expires_at: 'technical', created_at: 'technical',
    },
  },
  email_log: {
    purpose: 'Which emails the instance sent, to whom, and whether delivery failed. Never the body.',
    authority: 'Operational accountability for outbound mail.',
    access: 'The owner.',
    columns: {
      id: 'technical', user_id: 'identifier', to_address: 'contact', kind: 'none', subject: 'technical', status: 'technical',
      error: 'technical', created_at: 'technical', org_id: 'technical',
    },
  },
  source_files: {
    purpose: 'Spreadsheets uploaded to bring work in, kept byte-for-byte as the evidence each work item came from, with the scan result.',
    authority: 'Operational work records of the unit; bytes released after the intake retention window unless a hold covers them.',
    access: 'The uploader; the unit when uploaded as shared.',
    columns: {
      id: 'technical', user_id: 'identifier', unit_id: 'employment', visibility: 'none', filename: 'performance', content_type: 'technical',
      kind: 'technical', byte_size: 'technical', sha256: 'technical', scan_status: 'technical', scan_detail: 'technical', scanner: 'technical',
      scanned_at: 'technical', notes: 'technical', content: 'performance', deleted_at: 'technical', created_at: 'technical',
    },
  },
  import_jobs: {
    purpose: 'Each import run: the mapping used, what it inserted, updated or refused, and who ran it.',
    authority: 'Operational accountability for imported work.',
    access: 'The person who ran it; the unit when shared.',
    columns: {
      id: 'technical', source_file_id: 'technical', user_id: 'identifier', unit_id: 'employment', visibility: 'none', sheet_name: 'none',
      header_row: 'none', mapping: 'none', key_columns: 'none', status: 'technical', total_rows: 'none', processed_rows: 'none',
      inserted_rows: 'none', updated_rows: 'none', unchanged_rows: 'none', rejected_rows: 'none', rejections: 'performance',
      error: 'technical', idempotency_key: 'technical', started_at: 'technical', finished_at: 'technical', created_at: 'technical', updated_at: 'technical',
    },
  },
  work_items: {
    purpose: 'One piece of unit work (a document, a UMT, an open balance): its source values, stage, holder and the procedure it follows.',
    authority: 'Operational work records of the unit that owns the work item.',
    access: 'Current members of the unit for shared work; the author and holder for private work.',
    columns: {
      id: 'technical', unit_id: 'employment', owner_id: 'identifier', visibility: 'none', source_file_id: 'technical', import_job_id: 'technical',
      natural_key: 'none', row_hash: 'technical', source_row: 'technical', title: 'none', reference: 'none', due_date: 'none', amount: 'none',
      amount_type: 'none', quantity: 'none', unit_label: 'none', state: 'performance', data: 'none', claimed_by: 'identifier',
      claimed_at: 'performance', resolved_at: 'performance', source_changed_at: 'technical', version: 'technical', deleted_at: 'technical',
      created_at: 'technical', updated_at: 'technical', project_id: 'technical', stage: 'performance', waiting_category: 'performance',
      waiting_since: 'performance', blocked_reason: 'performance', procedure_key: 'none', procedure_version: 'none',
    },
  },
  work_actions: {
    purpose: 'Work recorded on an item through the older free-form path: what kind, how much, and whether it also went into the person’s record.',
    authority: 'Operational work records of the unit.',
    access: 'People who can read the work item.',
    columns: {
      id: 'technical', work_item_id: 'technical', user_id: 'identifier', unit_id: 'employment', kind: 'performance', note: 'performance',
      occurred_at: 'performance', quantity: 'performance', unit_label: 'performance', dollar_amount: 'performance', dollar_type: 'performance',
      activity_id: 'technical', idempotency_key: 'technical', created_at: 'technical',
    },
  },
  work_views: {
    purpose: 'Saved filters for the queue.',
    authority: 'Necessary to operate the product.',
    access: 'The person; the unit when shared.',
    columns: { id: 'technical', user_id: 'identifier', unit_id: 'employment', name: 'none', shared: 'none', config: 'none', created_at: 'technical', updated_at: 'technical' },
  },
  error_report_types: {
    purpose: 'The kinds of financial error report a Unit Instance files: ULO, OCMT, UMT, invoices on hold, sync errors and its own.',
    authority: 'Unit administration; kept by the Unit Instance’s Unit Managers, every change audited (ADR-0021).',
    access: 'Everyone who may read the Unit Instance’s error reports; changed by its Unit Managers. Not about a person.',
    columns: { id: 'technical', org_id: 'technical', code: 'none', name: 'none', description: 'none', active: 'none', created_by: 'identifier', created_at: 'technical', updated_at: 'technical' },
  },
  error_snapshots: {
    purpose: 'One financial error report as a unit filed it: the day it stands on, the file it was read from, how its columns were read, its counts, and who filed or withdrew it.',
    authority: 'Operational financial management records of the unit; filed once and never changed, withdrawn with a reason rather than deleted (ADR-0021).',
    access: 'Those who may view the unit’s shared records; filed and withdrawn by those who may post its work.',
    columns: {
      id: 'technical', org_id: 'technical', unit_id: 'employment', type_id: 'technical', source_file_id: 'technical', filename: 'performance', sha256: 'technical',
      as_of: 'technical', sheet_name: 'none', header_row: 'none', key_columns: 'none', columns: 'none', closed_statuses: 'none', row_count: 'none',
      open_count: 'none', open_cents: 'none', rejected_rows: 'none', rejections: 'performance', note: 'performance', filed_by: 'identifier', filed_at: 'technical',
      withdrawn_at: 'technical', withdrawn_by: 'identifier', withdrawn_reason: 'performance',
    },
  },
  error_snapshot_rows: {
    purpose: 'The rows of a filed error report, as the report gave them: each error, its amount, status and owner, and every column it kept.',
    authority: 'As error_snapshots. The owner is the name the report gives; a Marine of the unit is linked only when it names exactly one.',
    access: 'Those who may view the unit’s shared records. Figures by Marine need opening member records there.',
    columns: {
      snapshot_id: 'technical', natural_key: 'performance', source_row: 'technical', reference: 'performance', description: 'performance', category: 'performance',
      unit_text: 'employment', owner: 'identifier', owner_user_id: 'identifier', status: 'performance', closed: 'performance', amount_cents: 'performance',
      opened_on: 'performance', age_days: 'performance', data: 'performance',
    },
  },
  case_guidance: {
    purpose: 'Guidance the document diagnoser cites: official policy and system guidance for the service, a Unit Instance’s approved SOPs and validated SME workflows, and the resolved documents its unit leaders validated as examples.',
    authority: 'Official policy and system guidance are put on file by Vantage Administrators; SOPs and workflows by the Unit Instance’s Unit Managers; examples by a unit leader who did not resolve the document. Never changed or removed, retired with a reason; every change audited (ADR-0022).',
    access: 'Everyone whose document it speaks to. An example names its document only to those who may open that document. Not about a person.',
    columns: {
      id: 'technical', org_id: 'technical', authority: 'none', issue: 'none', section: 'none', text: 'performance', citation: 'performance', approved_by: 'identifier',
      effective_on: 'technical', work_item_id: 'technical', unit_id: 'employment', cause: 'performance', supersedes_id: 'technical', recorded_by: 'identifier',
      recorded_at: 'technical', retired_at: 'technical', retired_by: 'identifier', retired_reason: 'performance',
    },
  },
  diagnosis_feedback: {
    purpose: 'What people said about a document diagnosis’s recommendations: accepted, rejected, or corrected with the wording they would have given. A lead for the next document of the same kind in the Unit Instance, never policy (ADR-0073).',
    authority: 'Given by the people who may work the document; kept as given. A Unit Manager who puts a correction on file as the command’s guidance links it to that entry.',
    access: 'The person who gave it, on its document. Its counts reach the same recommendation on the Unit Instance’s other documents of the same kind; a correction’s words reach only readers who may open its document. Unit Managers read it in their console.',
    columns: {
      id: 'technical', org_id: 'technical', unit_id: 'employment', work_item_id: 'technical', issue: 'none', section: 'none', rec_key: 'technical',
      rec_text: 'performance', authority: 'none', verdict: 'performance', note: 'performance', engine_version: 'technical', recorded_by: 'identifier',
      recorded_at: 'technical', guidance_id: 'technical',
    },
  },
  course_sources: {
    purpose: 'The authoritative sources whose published course catalogs verify course values on trainings, with the authorization that approves each for Vantage.',
    authority: 'Registered by Vantage Administrators who hold Platform settings, naming the approving document and who approved it. Never changed or removed, withdrawn with a reason; every change audited (ADR-0029).',
    access: 'Vantage staff who can open the console (platform.view) read it; Vantage Administrators who hold Platform settings change it. A training verified against a source names it to whoever may read the training. Not about a person.',
    columns: {
      id: 'technical', name: 'none', authority: 'none', approval_reference: 'none', approved_by: 'identifier', approved_on: 'technical', notes: 'none',
      recorded_by: 'identifier', recorded_at: 'technical', withdrawn_at: 'technical', withdrawn_by: 'identifier', withdrawn_reason: 'none',
    },
  },
  course_catalog_loads: {
    purpose: 'Each catalog file loaded for a source: the day its data is as of, its hash and size, what it was found to hold, and when it was applied and replaced. The file itself is not kept.',
    authority: 'Loaded and applied by Vantage Administrators who hold Platform settings; every step audited (ADR-0029).',
    access: 'Vantage staff who can open the console (platform.view) read it; Vantage Administrators who hold Platform settings load, apply and discard. Not about a person.',
    columns: {
      id: 'technical', source_id: 'technical', status: 'technical', as_of: 'technical', file_name: 'none', file_sha256: 'technical', byte_size: 'technical',
      entry_count: 'technical', preview: 'none', staged_by: 'identifier', staged_at: 'technical', applied_by: 'identifier', applied_at: 'technical',
      superseded_at: 'technical', discarded_at: 'technical',
    },
  },
  course_catalog_entries: {
    purpose: 'One course as a source’s catalog lists it: code, name, provider, description, hours, CEUs, category, requirements and the ranks and MOSs it names. Kept once applied, so a training verified against it can say what the source said.',
    authority: 'Published by the approved source; loaded by Vantage Administrators (ADR-0029).',
    access: 'Everyone signed in, by course code. Not about a person.',
    columns: {
      id: 'technical', load_id: 'technical', line: 'technical', code: 'none', code_key: 'technical', name: 'none', provider: 'none', description: 'none',
      hours: 'none', ceus: 'none', category: 'none', requirements: 'none', ranks: 'none', mos: 'none',
    },
  },
  report_definitions: {
    purpose: 'A saved report: which report, and the filters it runs with, which may name the Marine it is about. Never its figures.',
    authority: 'Necessary to operate the product.',
    access: 'The person; the unit when shared, which never names a Marine. Running it checks the reader’s authority again.',
    columns: {
      id: 'technical', user_id: 'identifier', unit_id: 'employment', visibility: 'none', name: 'none', type: 'none', params: 'identifier',
      created_at: 'technical', updated_at: 'technical',
    },
  },
  report_drafts: {
    purpose: 'Evaluation input (JEPES, FITREP) being assembled about a named person, with its revisions.',
    authority: 'Prepared under the evaluation program. About a named person and treated as sensitive.',
    access: 'The author and, when shared, the unit leaders with evaluation permission.',
    columns: {
      id: 'technical', user_id: 'identifier', subject_id: 'identifier', unit_id: 'employment', visibility: 'none', title: 'performance',
      period_start: 'performance', period_end: 'performance', track: 'employment', latest_revision: 'technical', version: 'technical',
      deleted_at: 'technical', created_at: 'technical', updated_at: 'technical',
    },
  },
  report_revisions: {
    purpose: 'Each saved version of a report draft and the records it was built from.',
    authority: 'As report_drafts.',
    access: 'As report_drafts.',
    columns: {
      id: 'technical', report_id: 'technical', revision: 'technical', title: 'performance', period_start: 'performance', period_end: 'performance',
      sections: 'performance', source_snapshots: 'performance', note: 'performance', created_by: 'identifier', created_at: 'technical',
    },
  },
  contacts: {
    purpose: 'People outside the unit the work is coordinated with: vendors, contracting officers, DFAS, other agencies.',
    authority: 'Operational contact records.',
    access: 'The author; the unit when shared.',
    columns: {
      id: 'technical', owner_id: 'identifier', unit_id: 'employment', visibility: 'none', name: 'identifier', email: 'contact',
      organization: 'employment', role: 'employment', phone: 'contact', notes: 'contact', version: 'technical', deleted_at: 'technical',
      created_at: 'technical', updated_at: 'technical',
    },
  },
  threads: {
    purpose: 'A correspondence thread about work: who it is with, where it stands, and when a response or key supporting document arrived.',
    authority: 'Operational correspondence records of the unit.',
    access: 'The owner; the unit when shared.',
    columns: {
      id: 'technical', owner_id: 'identifier', unit_id: 'employment', visibility: 'none', contact_id: 'technical', subject: 'performance',
      state: 'performance', follow_up_at: 'performance', last_message_at: 'technical', response_at: 'performance', ksd_at: 'performance',
      resolved_at: 'performance', provider: 'technical', provider_thread_id: 'technical', connector_id: 'technical', version: 'technical',
      deleted_at: 'technical', created_at: 'technical', updated_at: 'technical',
    },
  },
  thread_messages: {
    purpose: 'The messages in a thread, sanitised: remote images and active content are blocked and recorded as blocked.',
    authority: 'As threads.',
    access: 'As threads.',
    columns: {
      id: 'technical', thread_id: 'technical', direction: 'none', provider_message_id: 'technical', connector_id: 'technical', source: 'technical',
      from_name: 'identifier', from_email: 'contact', to_emails: 'contact', cc_emails: 'contact', sent_at: 'technical', subject: 'performance',
      body_text: 'performance', body_html: 'performance', blocked_remote_images: 'technical', blocked_active_content: 'technical',
      attachments: 'performance', created_by: 'identifier', created_at: 'technical',
    },
  },
  thread_links: {
    purpose: 'Which work items a thread is about.',
    authority: 'As threads.',
    access: 'People who can read both the thread and the work item.',
    columns: { id: 'technical', thread_id: 'technical', work_item_id: 'technical', created_by: 'identifier', created_at: 'technical' },
  },
  connectors: {
    purpose: 'A person’s read-only connection to their Microsoft 365 mailbox: which cloud, which account it signed in as, and its encrypted sign-in.',
    authority: 'Voluntarily authorized by the person for their own mailbox.',
    access: 'The person. An operator can see that a connection exists, never read through it; tokens never leave the server.',
    columns: {
      id: 'technical', user_id: 'identifier', provider: 'technical', cloud: 'technical', account_label: 'contact', access: 'technical',
      status: 'technical', scopes: 'technical', delta_token: 'authentication', last_sync_at: 'technical', last_error: 'technical',
      created_at: 'technical', updated_at: 'technical', access_token_enc: 'authentication', refresh_token_enc: 'authentication',
      token_expires_at: 'technical', account_id: 'identifier', account_address: 'contact', tenant_id: 'technical', authorized_at: 'technical',
    },
  },
  oidc_states: {
    purpose: 'An organization sign-in in progress: hashes of its state, its nonce and the cookie of the browser that began it, and its sealed PKCE verifier, for ten minutes, once.',
    authority: 'Necessary to complete a sign-in safely.',
    access: 'Nobody reads it; a returning sign-in is matched against the hash.',
    columns: { state_hash: 'authentication', nonce_hash: 'authentication', verifier_enc: 'authentication', browser_hash: 'authentication', face: 'technical', consented: 'technical', return_to: 'technical', created_at: 'technical', expires_at: 'technical', used_at: 'technical' },
  },
  connector_auth_states: {
    purpose: 'A mailbox sign-in in progress: the hash of its state value and its encrypted PKCE verifier, for ten minutes, once.',
    authority: 'Necessary to complete a sign-in safely.',
    access: 'Nobody reads it; a returning sign-in is matched against the hash.',
    columns: { state_hash: 'authentication', connector_id: 'technical', user_id: 'identifier', verifier_enc: 'authentication', created_at: 'technical', expires_at: 'technical', used_at: 'technical' },
  },
  comments: {
    purpose: 'Discussion on a record or work document (ADR-0031): comments, questions and review requests to one named person, their answers, and the notes assignments carry, with mentions.',
    authority: 'Operational communication about the record it hangs on.',
    access: 'Whoever can read the record it is on; what was said on a counseling before it was final, only its counselor and its Marine.',
    columns: {
      id: 'technical', record_table: 'none', record_id: 'technical', author_id: 'identifier', unit_id: 'employment', body: 'performance',
      mentions: 'identifier', edited_at: 'technical', deleted_at: 'technical', created_at: 'technical',
      kind: 'none', addressee_id: 'identifier', state: 'none', reply_to: 'technical', closed_by: 'identifier', closed_at: 'technical', private: 'none',
    },
  },
  unit_invites: {
    purpose: 'Invitation links into a unit. The code is stored only as a hash.',
    authority: 'Necessary to operate enrolment.',
    access: 'Leaders of the unit.',
    columns: {
      id: 'technical', unit_id: 'employment', code_hash: 'authentication', code_hint: 'technical', created_by: 'identifier', role_id: 'employment',
      note: 'none', max_uses: 'none', uses: 'none', expires_at: 'technical', revoked_at: 'technical', created_at: 'technical',
    },
  },
  unit_invite_uses: {
    purpose: 'Who joined through which invitation.',
    authority: 'Enrolment accountability.',
    access: 'Leaders of the unit.',
    columns: { id: 'technical', invite_id: 'technical', user_id: 'identifier', created_at: 'technical' },
  },
  support_tickets: {
    purpose: 'Requests for help from people using the instance.',
    authority: 'Operational support records.',
    access: 'The requester and the operators handling it.',
    columns: {
      id: 'technical', requester_id: 'identifier', requester_email: 'contact', requester_name: 'identifier', unit_id: 'employment',
      subject: 'technical', category: 'none', state: 'technical', priority: 'none', assigned_to: 'identifier', resolved_at: 'technical',
      closed_at: 'technical', version: 'technical', deleted_at: 'technical', created_at: 'technical', updated_at: 'technical',
    },
  },
  support_messages: {
    purpose: 'The conversation on a support request, including internal operator notes.',
    authority: 'As support_tickets.',
    access: 'The requester sees public messages; operators see all.',
    columns: { id: 'technical', ticket_id: 'technical', author_id: 'identifier', body: 'technical', internal: 'none', created_at: 'technical' },
  },
  demo_workspaces: {
    purpose: 'A visitor’s synthetic demo workspace and when it expires. Every person in it is invented.',
    authority: 'Demo operation only; the demo instance holds no real person.',
    access: 'The visitor holding the workspace.',
    columns: { id: 'technical', unit_id: 'technical', persona_user_id: 'technical', leader_user_id: 'technical', created_at: 'technical', last_used_at: 'technical', expires_at: 'technical' },
  },
  work_event_seals: {
    purpose: 'The per-case hash chain over work history, so a changed, removed or inserted entry is detectable.',
    authority: 'Integrity control for the work history.',
    access: 'Nobody edits it; verification reads it.',
    columns: { event_id: 'technical', work_item_id: 'technical', seq: 'technical', prev_hash: 'technical', entry_hash: 'technical', sealed_at: 'technical' },
  },
  work_event_heads: {
    purpose: 'The signed head of each document’s history chain, anchored daily into the audit chain.',
    authority: 'Integrity control for the work history.',
    access: 'Nobody edits it; verification reads it.',
    columns: { work_item_id: 'technical', hash: 'technical', count: 'technical', mac: 'authentication', updated_at: 'technical' },
  },
  product_events: {
    purpose: 'Whether the product works: which screens get used and where people give up. Holds names and numbers only, never anything anybody typed.',
    authority: 'Operational measurement. Reported only in aggregate above a minimum cohort size.',
    access: 'The owner, as counts. Never as one person’s row.',
    columns: {
      id: 'technical', name: 'none', user_id: 'identifier', unit_id: 'employment', session_id: 'technical',
      origin: 'none', properties: 'none', form_ms: 'none', active_editor_ms: 'none', confirmed_work_minutes: 'none',
      occurred_at: 'technical', received_at: 'technical',
    },
  },
};

const SENSITIVE: PiiCategory[] = ['identifier', 'contact', 'employment', 'performance', 'authentication'];

/**
 * The inventory from the live schema. For one organization (the Unit Manager console), each table's rows are counted as far
 * as they are that organization's: by its units, or its org_id, or its members for accounts. A table that belongs to
 * the service as a whole says so instead of counting other organizations' rows.
 */
export function buildInventory(ctx: AppContext, orgId?: string): Inventory {
  const { db } = ctx;
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name);
  const schedules = new Map((orgId ? listSchedules(ctx, orgId) : []).map((s) => [s.record_type, s]));
  const orgUnits = orgId ? JSON.stringify((db.prepare('SELECT id FROM units WHERE org_id = ?').all(orgId) as Array<{ id: string }>).map((u) => u.id)) : '[]';
  const countRows = (table: string, live: string[]): number => {
    if (!orgId) return (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    if (live.includes('org_id')) return (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE org_id = ?`).get(orgId) as { n: number }).n;
    if (live.includes('unit_id')) return (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE unit_id IN (SELECT value FROM json_each(?))`).get(orgUnits) as { n: number }).n;
    if (table === 'users') return (db.prepare('SELECT COUNT(DISTINCT user_id) AS n FROM unit_members WHERE unit_id IN (SELECT value FROM json_each(?))').get(orgUnits) as { n: number }).n;
    return -1;
  };

  const out: InventoryTable[] = [];
  const undeclared: string[] = [];
  let unclassifiedColumns = 0; let staleColumns = 0; let piiTables = 0;

  for (const table of tables) {
    const declaration = DECLARATIONS[table];
    const live = (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);
    if (!declaration) undeclared.push(table);

    const columns = live.map((column) => ({
      column,
      category: (declaration?.columns[column] ?? 'unclassified') as PiiCategory | 'unclassified',
    }));
    const unclassified = columns.filter((c) => c.category === 'unclassified').map((c) => c.column);
    const stale = declaration ? Object.keys(declaration.columns).filter((c) => !live.includes(c)) : [];
    unclassifiedColumns += unclassified.length;
    staleColumns += stale.length;
    if (columns.some((c) => SENSITIVE.includes(c.category as PiiCategory))) piiTables += 1;

    const schedule = schedules.get(table);
    let rows: number;
    try { rows = countRows(table, live); } catch { rows = -1; }

    out.push({
      table,
      purpose: declaration?.purpose ?? null,
      authority: declaration?.authority ?? null,
      access: declaration?.access ?? null,
      rows,
      retention: schedule ? { retain_days: schedule.retain_days, disposition: schedule.disposition, authority: schedule.authority, enabled: Boolean(schedule.enabled) } : null,
      columns,
      unclassified,
      stale,
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    instance: orgId ? ((db.prepare('SELECT name FROM organizations WHERE id = ?').get(orgId) as { name: string } | undefined)?.name ?? orgId) : (ctx.runtime.displayName || 'Vantage'),
    tables: out,
    summary: { tables: tables.length, declared: tables.length - undeclared.length, undeclared, unclassifiedColumns, staleColumns, piiTables },
  };
}

export function inventoryMarkdown(inv: Inventory): string {
  const lines: string[] = [];
  lines.push(`# Data inventory: ${inv.instance}`, '', `Generated ${inv.generatedAt} from the live schema.`, '');
  lines.push(`${inv.summary.tables} tables, ${inv.summary.piiTables} holding personal information.`);
  if (inv.summary.unclassifiedColumns) lines.push('', `**${inv.summary.unclassifiedColumns} columns are unclassified.** Each one is a question this assessment cannot yet answer.`);
  if (inv.summary.staleColumns) lines.push('', `**${inv.summary.staleColumns} declared columns no longer exist.** The declaration has drifted from the schema.`);
  if (inv.summary.undeclared.length) lines.push('', `**Undeclared tables:** ${inv.summary.undeclared.join(', ')}`);

  for (const t of inv.tables) {
    lines.push('', `## ${t.table}`, '');
    lines.push(`- **Rows:** ${t.rows < 0 ? 'held for the service as a whole' : t.rows.toLocaleString()}`);
    lines.push(`- **Purpose:** ${t.purpose ?? '_not declared_'}`);
    lines.push(`- **Authority:** ${t.authority ?? '_not declared_'}`);
    lines.push(`- **Who can see it:** ${t.access ?? '_not declared_'}`);
    lines.push(`- **Retention:** ${t.retention ? `${t.retention.retain_days} days, then ${t.retention.disposition}${t.retention.authority ? `, under ${t.retention.authority}` : ''}${t.retention.enabled ? '' : ' (schedule not enabled)'}` : '_no schedule set_'}`);
    const sensitive = t.columns.filter((c) => SENSITIVE.includes(c.category as PiiCategory));
    if (sensitive.length) {
      lines.push('', '| Column | Category |', '| --- | --- |');
      for (const c of sensitive) lines.push(`| ${c.column} | ${c.category} |`);
    }
    if (t.unclassified.length) lines.push('', `_Unclassified: ${t.unclassified.join(', ')}_`);
    if (t.stale.length) lines.push('', `_Declared but absent: ${t.stale.join(', ')}_`);
  }
  return lines.join('\n');
}
