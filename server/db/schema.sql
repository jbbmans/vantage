PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ranks (
  id    TEXT PRIMARY KEY,
  grade TEXT NOT NULL,
  abbr  TEXT NOT NULL,
  name  TEXT NOT NULL,
  tier  TEXT NOT NULL,
  sort  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id                   TEXT PRIMARY KEY,
  username             TEXT NOT NULL COLLATE NOCASE UNIQUE,
  email                TEXT COLLATE NOCASE,
  password_hash        TEXT NOT NULL,
  first_name           TEXT NOT NULL,
  last_name            TEXT NOT NULL,
  middle_initial       TEXT,
  rank_id              TEXT REFERENCES ranks(id),
  mos                  TEXT,
  eas                  TEXT,
  is_operator          INTEGER NOT NULL DEFAULT 0 CHECK (is_operator IN (0, 1)),
  active               INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0, 1)),
  totp_secret          TEXT,
  totp_enabled         INTEGER NOT NULL DEFAULT 0 CHECK (totp_enabled IN (0, 1)),
  totp_pending         TEXT,
  totp_last_step       INTEGER,
  prefs                TEXT NOT NULL DEFAULT '{}',
  digest_last_sent_at  TEXT,
  last_login_at        TEXT,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email) WHERE email IS NOT NULL;

CREATE TABLE IF NOT EXISTS readiness (
  user_id           TEXT PRIMARY KEY REFERENCES users(id),
  pft_score         INTEGER,
  cft_score         INTEGER,
  rifle_qual        TEXT,
  mcmap_belt        TEXT,
  ceus              REAL,
  college_credits   REAL,
  degree            TEXT,
  pme_complete      TEXT,
  cmd_character     REAL,
  cmd_mos           REAL,
  cmd_leadership    REAL,
  fitrep_period_end TEXT,
  rifle_score               INTEGER CHECK (rifle_score IS NULL OR rifle_score BETWEEN 0 AND 350),
  rifle_destroys            INTEGER CHECK (rifle_destroys IS NULL OR rifle_destroys BETWEEN 0 AND 50),
  rifle_drills              INTEGER CHECK (rifle_drills IS NULL OR rifle_drills BETWEEN 0 AND 3),
  mcmap_instructor          INTEGER CHECK (mcmap_instructor IS NULL OR mcmap_instructor IN (0, 1)),
  associate_degrees         INTEGER CHECK (associate_degrees IS NULL OR associate_degrees BETWEEN 0 AND 9),
  courses_in_service        INTEGER CHECK (courses_in_service IS NULL OR courses_in_service BETWEEN 0 AND 99),
  courses_in_grade          INTEGER CHECK (courses_in_grade IS NULL OR courses_in_grade BETWEEN 0 AND 99),
  mos_qual_points           INTEGER CHECK (mos_qual_points IS NULL OR mos_qual_points BETWEEN 0 AND 100),
  bonus_di_school           INTEGER CHECK (bonus_di_school IS NULL OR bonus_di_school IN (0, 1)),
  bonus_recruiter_school    INTEGER CHECK (bonus_recruiter_school IS NULL OR bonus_recruiter_school IN (0, 1)),
  bonus_msg_school          INTEGER CHECK (bonus_msg_school IS NULL OR bonus_msg_school IN (0, 1)),
  bonus_combat_instructor   INTEGER CHECK (bonus_combat_instructor IS NULL OR bonus_combat_instructor IN (0, 1)),
  bonus_security_forces     INTEGER CHECK (bonus_security_forces IS NULL OR bonus_security_forces IN (0, 1)),
  bonus_reserve_affiliation INTEGER CHECK (bonus_reserve_affiliation IS NULL OR bonus_reserve_affiliation IN (0, 1)),
  recruiting_referrals      INTEGER CHECK (recruiting_referrals IS NULL OR recruiting_referrals BETWEEN 0 AND 99),
  updated_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id                  TEXT PRIMARY KEY,
  user_id             TEXT NOT NULL REFERENCES users(id),
  created_at          TEXT NOT NULL,
  last_used_at        TEXT NOT NULL,
  expires_at          TEXT NOT NULL,
  absolute_expires_at TEXT NOT NULL,
  sudo_until          TEXT,
  method              TEXT NOT NULL DEFAULT 'password',
  ip                  TEXT,
  user_agent          TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS passkeys (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  public_key   BLOB NOT NULL,
  counter      INTEGER NOT NULL DEFAULT 0,
  transports   TEXT NOT NULL DEFAULT '[]',
  device_type  TEXT,
  backed_up    INTEGER NOT NULL DEFAULT 0,
  name         TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_passkeys_user ON passkeys(user_id);

CREATE TABLE IF NOT EXISTS recovery_codes (
  id        TEXT PRIMARY KEY,
  user_id   TEXT NOT NULL REFERENCES users(id),
  code_hash TEXT NOT NULL,
  used_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_recovery_user ON recovery_codes(user_id);

CREATE TABLE IF NOT EXISTS tokens (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('reset', 'invite', 'login_mfa', 'email_change')),
  token_hash TEXT NOT NULL UNIQUE,
  user_id    TEXT REFERENCES users(id),
  email      TEXT,
  payload    TEXT NOT NULL DEFAULT '{}',
  expires_at TEXT NOT NULL,
  used_at    TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tokens_kind ON tokens(kind, expires_at);

-- Short-lived, single-use WebAuthn challenges survive a process restart. They are not portable account records.
CREATE TABLE IF NOT EXISTS passkey_challenges (
  key_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('registration', 'authentication')),
  challenge TEXT NOT NULL,
  user_id TEXT REFERENCES users(id),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_passkey_challenges_expiry ON passkey_challenges(expires_at);

CREATE TABLE IF NOT EXISTS units (
  id            TEXT PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  short_name    TEXT,
  echelon       TEXT NOT NULL DEFAULT 'section',
  location      TEXT,
  parent_id     TEXT REFERENCES units(id),
  owner_user_id TEXT REFERENCES users(id),
  active        INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at    TEXT NOT NULL,
  -- The organization (tenant) the unit belongs to; set by trigger from the parent, or founding one at the top.
  org_id        TEXT
);
CREATE INDEX IF NOT EXISTS idx_units_parent ON units(parent_id);
CREATE INDEX IF NOT EXISTS idx_units_owner ON units(owner_user_id);

CREATE TABLE IF NOT EXISTS unit_members (
  user_id    TEXT NOT NULL REFERENCES users(id),
  unit_id    TEXT NOT NULL REFERENCES units(id),
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  billet     TEXT,
  joined_at  TEXT NOT NULL,
  invited_by TEXT REFERENCES users(id),
  -- The billet from the Unit Instance's catalogue (ADR-0012) this membership fills, when it fills one; billet above keeps
  -- its title, so a membership with no catalogue billet still says what it is (ADR-0017, migration 024).
  billet_id  TEXT REFERENCES unit_billets(id),
  -- When the assignment to this unit began and is due to end, as calendar days (YYYY-MM-DD). joined_at is when the
  -- account joined the unit in Vantage, which is seldom the day the Marine reported.
  assignment_start TEXT,
  assignment_end   TEXT,
  PRIMARY KEY (user_id, unit_id)
);
CREATE INDEX IF NOT EXISTS idx_unit_members_unit ON unit_members(unit_id);

-- unit_members says who belongs where now; this says who belonged where, and when (ADR-0009). Database triggers keep it
-- (migration 018), so every way a membership starts, changes or ends is written: one row per stretch of the same unit,
-- billet and primary flag, open while ended_at is NULL. The person's identity (users) never changes with it.
CREATE TABLE IF NOT EXISTS unit_membership_periods (
  id           INTEGER PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  unit_id      TEXT NOT NULL REFERENCES units(id),
  billet       TEXT,
  is_primary   INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  started_at   TEXT NOT NULL,
  ended_at     TEXT,
  start_reason TEXT,
  end_reason   TEXT,
  started_by   TEXT REFERENCES users(id),
  ended_by     TEXT REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_membership_periods_user ON unit_membership_periods(user_id, started_at);
CREATE INDEX IF NOT EXISTS idx_membership_periods_unit ON unit_membership_periods(unit_id, started_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_membership_periods_open ON unit_membership_periods(user_id, unit_id) WHERE ended_at IS NULL;

CREATE TABLE IF NOT EXISTS roles (
  id          TEXT PRIMARY KEY,
  unit_id     TEXT NOT NULL REFERENCES units(id),
  key         TEXT,
  name        TEXT NOT NULL,
  description TEXT,
  color       TEXT,
  position    INTEGER NOT NULL DEFAULT 0,
  permissions INTEGER NOT NULL DEFAULT 0,
  is_default  INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  is_system   INTEGER NOT NULL DEFAULT 0 CHECK (is_system IN (0, 1)),
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_roles_unit ON roles(unit_id);

CREATE TABLE IF NOT EXISTS member_roles (
  user_id    TEXT NOT NULL REFERENCES users(id),
  role_id    TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  unit_id    TEXT NOT NULL REFERENCES units(id),
  granted_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  -- A grant held until a date (an acting billet); past it, the grant confers nothing.
  expires_at TEXT,
  PRIMARY KEY (user_id, role_id)
);
CREATE INDEX IF NOT EXISTS idx_member_roles_unit ON member_roles(unit_id, user_id);
CREATE TRIGGER IF NOT EXISTS member_roles_unit_match
BEFORE INSERT ON member_roles
FOR EACH ROW WHEN NOT EXISTS (SELECT 1 FROM roles r WHERE r.id = NEW.role_id AND r.unit_id = NEW.unit_id)
BEGIN
  SELECT RAISE(ABORT, 'role and grant unit mismatch');
END;

CREATE TABLE IF NOT EXISTS activities (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id),
  unit_id        TEXT REFERENCES units(id),
  visibility     TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unit')),
  date           TEXT,
  -- When it ran, if longer than a day or at a time of day (ADR-0018, migration 026): date is its first day, end_date its
  -- last, start_time and end_time the wall clock at each end (HH:MM), and ongoing that it has begun and not ended yet.
  end_date       TEXT,
  start_time     TEXT CHECK (start_time IS NULL OR start_time GLOB '[01][0-9]:[0-5][0-9]' OR start_time GLOB '2[0-3]:[0-5][0-9]'),
  end_time       TEXT CHECK (end_time IS NULL OR end_time GLOB '[01][0-9]:[0-5][0-9]' OR end_time GLOB '2[0-3]:[0-5][0-9]'),
  ongoing        INTEGER NOT NULL DEFAULT 0 CHECK (ongoing IN (0, 1)),
  title          TEXT NOT NULL,
  category       TEXT,
  eval_area      TEXT,
  quantity       REAL,
  unit_label     TEXT,
  dollar_amount  REAL,
  dollar_type    TEXT,
  result         TEXT,
  organization   TEXT,
  system         TEXT,
  project_id     TEXT,
  status         TEXT NOT NULL DEFAULT 'completed',
  notes          TEXT,
  evidence_links TEXT NOT NULL DEFAULT '[]',
  fingerprint    TEXT,
  -- When its owner said this entry is work they did, though it reads like an award or a course (ADR-0015).
  kind_confirmed_at TEXT,
  version        INTEGER NOT NULL DEFAULT 1,
  frozen_at      TEXT,
  deleted_at     TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activities_user_date ON activities(user_id, date);
CREATE INDEX IF NOT EXISTS idx_activities_unit ON activities(unit_id, visibility, date);
CREATE INDEX IF NOT EXISTS idx_activities_unit_rollup
  ON activities(unit_id, visibility, date, user_id, dollar_amount, quantity, eval_area)
  WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_activities_fingerprint ON activities(user_id, fingerprint) WHERE fingerprint IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS projects (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  unit_id      TEXT REFERENCES units(id),
  visibility   TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unit')),
  name         TEXT NOT NULL,
  description  TEXT,
  status       TEXT NOT NULL DEFAULT 'active',
  priority     TEXT NOT NULL DEFAULT 'medium',
  progress     REAL NOT NULL DEFAULT 0,
  start_date   TEXT,
  target_date  TEXT,
  organization TEXT,
  version      INTEGER NOT NULL DEFAULT 1,
  frozen_at    TEXT,
  deleted_at   TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id);
CREATE INDEX IF NOT EXISTS idx_projects_unit ON projects(unit_id, visibility);

CREATE TABLE IF NOT EXISTS tasks (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id),
  assignee_id TEXT REFERENCES users(id),
  unit_id     TEXT REFERENCES units(id),
  visibility  TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unit')),
  project_id  TEXT,
  title       TEXT NOT NULL,
  notes       TEXT,
  status      TEXT NOT NULL DEFAULT 'planned',
  priority    TEXT NOT NULL DEFAULT 'medium',
  due_date    TEXT,
  version     INTEGER NOT NULL DEFAULT 1,
  frozen_at   TEXT,
  deleted_at  TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_user ON tasks(user_id);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id);
CREATE INDEX IF NOT EXISTS idx_tasks_unit ON tasks(unit_id, visibility);

CREATE TABLE IF NOT EXISTS goals (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id),
  assignee_id   TEXT REFERENCES users(id),
  unit_id       TEXT REFERENCES units(id),
  visibility    TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unit')),
  title         TEXT NOT NULL,
  description   TEXT,
  type          TEXT NOT NULL DEFAULT 'quarterly',
  category      TEXT,
  metric        TEXT NOT NULL DEFAULT 'manual',
  current_value REAL NOT NULL DEFAULT 0,
  target_value  REAL,
  unit_label    TEXT,
  status        TEXT NOT NULL DEFAULT 'active',
  period_start  TEXT,
  period_end    TEXT,
  version       INTEGER NOT NULL DEFAULT 1,
  frozen_at     TEXT,
  deleted_at    TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_goals_user ON goals(user_id);
CREATE INDEX IF NOT EXISTS idx_goals_unit ON goals(unit_id, visibility);

CREATE TABLE IF NOT EXISTS trainings (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id),
  unit_id    TEXT REFERENCES units(id),
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unit')),
  date       TEXT,
  -- As an activity's (ADR-0018): a course's first and last day, its times, and whether it is still running.
  end_date   TEXT,
  start_time TEXT CHECK (start_time IS NULL OR start_time GLOB '[01][0-9]:[0-5][0-9]' OR start_time GLOB '2[0-3]:[0-5][0-9]'),
  end_time   TEXT CHECK (end_time IS NULL OR end_time GLOB '[01][0-9]:[0-5][0-9]' OR end_time GLOB '2[0-3]:[0-5][0-9]'),
  ongoing    INTEGER NOT NULL DEFAULT 0 CHECK (ongoing IN (0, 1)),
  title      TEXT NOT NULL,
  type       TEXT,
  hours      REAL,
  provider   TEXT,
  status     TEXT NOT NULL DEFAULT 'completed',
  notes      TEXT,
  version    INTEGER NOT NULL DEFAULT 1,
  frozen_at  TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  -- The course code its person entered and the CEUs it earned (ADR-0029, migration 036). What of it an approved
  -- source's catalog verifies is the server's to work out on every write, never a request's or a file's: the catalog
  -- entry it was checked against, which of its values matched that entry (a JSON list of code, title, provider, hours
  -- and ceus) and when. Anything else filled in is manual. Its index (idx_trainings_course_entry) is migration 036's.
  course_code        TEXT CHECK (course_code IS NULL OR length(course_code) BETWEEN 1 AND 40),
  ceus               REAL CHECK (ceus IS NULL OR (ceus >= 0 AND ceus <= 1000)),
  course_entry_id    TEXT REFERENCES course_catalog_entries(id),
  course_verified    TEXT CHECK (course_verified IS NULL OR (json_valid(course_verified) AND json_type(course_verified) = 'array')),
  course_verified_at TEXT CHECK ((course_verified_at IS NULL) = (course_entry_id IS NULL) AND (course_verified_at IS NULL) = (course_verified IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_trainings_user ON trainings(user_id);
CREATE INDEX IF NOT EXISTS idx_trainings_unit ON trainings(unit_id, visibility);

CREATE TABLE IF NOT EXISTS awards (
  id                    TEXT PRIMARY KEY,
  user_id               TEXT NOT NULL REFERENCES users(id),
  unit_id               TEXT REFERENCES units(id),
  visibility            TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unit')),
  -- The period the award recognizes runs from period_start to date, the award date (ADR-0018, migration 026).
  period_start          TEXT,
  date                  TEXT,
  name                  TEXT NOT NULL,
  type                  TEXT NOT NULL DEFAULT 'personal_award',
  status                TEXT NOT NULL DEFAULT 'planned',
  recommending_official TEXT,
  approving_authority   TEXT,
  citation              TEXT,
  notes                 TEXT,
  submitted_at          TEXT,
  approved_at           TEXT,
  presented_at          TEXT,
  -- Who entered it: the person, or the leader who recommended them. A recommendation is its recorder's and the chain's
  -- to change, not its subject's (ADR-0015). 023 fills older rows from their create entry, else the person themselves.
  recorded_by           TEXT REFERENCES users(id),
  version               INTEGER NOT NULL DEFAULT 1,
  frozen_at             TEXT,
  deleted_at            TEXT,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_awards_user ON awards(user_id);
CREATE INDEX IF NOT EXISTS idx_awards_unit ON awards(unit_id, visibility);

CREATE TABLE IF NOT EXISTS counselings (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id),
  counselor_id    TEXT REFERENCES users(id),
  counselor_name  TEXT,
  unit_id         TEXT REFERENCES units(id),
  visibility      TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unit')),
  date            TEXT,
  type            TEXT NOT NULL DEFAULT 'monthly',
  summary         TEXT NOT NULL,
  strengths       TEXT,
  improvements    TEXT,
  goals_set       TEXT,
  follow_up_date  TEXT,
  acknowledged_at TEXT,
  version         INTEGER NOT NULL DEFAULT 1,
  frozen_at       TEXT,
  deleted_at      TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  -- Its workflow (ADR-0027, migration 035). A counseling a leader writes for a Marine is a draft, its counselor's
  -- alone; shared for review, its counselor's and its Marine's; or final. A Marine's own notes, and everything written
  -- before 035, are final.
  stage           TEXT NOT NULL DEFAULT 'final' CHECK (stage IN ('draft', 'review', 'final')),
  -- Which text it is: 1 as finalized, one more for each amendment. What each amendment replaced is in counseling_revisions.
  revision        INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  finalized_at    TEXT,
  finalized_by    TEXT REFERENCES users(id),
  -- Who it is about and who counseled, as they stood when it was finalized: the worksheet prints these (JSON).
  particulars     TEXT
);
CREATE INDEX IF NOT EXISTS idx_counselings_user ON counselings(user_id);
CREATE INDEX IF NOT EXISTS idx_counselings_counselor ON counselings(counselor_id);
CREATE INDEX IF NOT EXISTS idx_counselings_unit ON counselings(unit_id, visibility);

-- A counseling's amendment history (ADR-0027): what a final counseling said before each amendment, with who
-- amended it, when, why, which fields changed, and whether its Marine had acknowledged what was replaced. Written with
-- the amendment it records and kept as written; only its words are ever changed, to the retention notice when a
-- schedule anonymizes the counseling. It goes when its counseling is destroyed.
CREATE TABLE IF NOT EXISTS counseling_revisions (
  id              TEXT PRIMARY KEY,
  counseling_id   TEXT NOT NULL REFERENCES counselings(id) ON DELETE CASCADE,
  -- The unit the counseling stood in when it was amended.
  unit_id         TEXT REFERENCES units(id),
  -- The revision this amendment replaced.
  revision        INTEGER NOT NULL CHECK (revision >= 1),
  -- What the counseling said at that revision, and its particulars (JSON).
  content         TEXT NOT NULL,
  finalized_at    TEXT,
  acknowledged_at TEXT,
  amended_by      TEXT NOT NULL REFERENCES users(id),
  reason          TEXT NOT NULL,
  -- The fields the amendment changed, by name.
  changed         TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  UNIQUE (counseling_id, revision)
);
CREATE INDEX IF NOT EXISTS idx_counseling_revisions_amender ON counseling_revisions(amended_by);
CREATE TRIGGER IF NOT EXISTS counseling_revisions_kept BEFORE UPDATE OF id, counseling_id, unit_id, revision, finalized_at, acknowledged_at, amended_by, changed, created_at ON counseling_revisions FOR EACH ROW
BEGIN SELECT RAISE(ABORT, 'a counseling revision is kept as it was written'); END;
CREATE TRIGGER IF NOT EXISTS counseling_revisions_words_kept BEFORE UPDATE OF content, reason ON counseling_revisions FOR EACH ROW
  WHEN (NEW.content IS NOT OLD.content AND NEW.content IS NOT '[redacted under retention schedule]') OR (NEW.reason IS NOT OLD.reason AND NEW.reason IS NOT '[redacted under retention schedule]')
BEGIN SELECT RAISE(ABORT, 'a counseling revision is kept as it was written'); END;

CREATE TABLE IF NOT EXISTS attachments (
  id            TEXT PRIMARY KEY,
  record_table  TEXT NOT NULL,
  record_id     TEXT NOT NULL,
  uploaded_by   TEXT NOT NULL REFERENCES users(id),
  -- The unit its record sat in when the file was added, as a comment keeps (ADR-0008).
  unit_id       TEXT REFERENCES units(id),
  original_name TEXT NOT NULL,
  mime_type     TEXT NOT NULL,
  size_bytes    INTEGER NOT NULL,
  sha256        TEXT NOT NULL,
  content       BLOB NOT NULL,
  created_at    TEXT NOT NULL,
  deleted_at    TEXT,
  -- What the file is evidence of, and a line on what it shows (ADR-0025). The list is shared/attachments.ts
  -- EVIDENCE_KINDS. Not tied to record_table: a file follows an entry that moves between record types (ADR-0015).
  kind          TEXT CHECK (kind IS NULL OR kind IN ('certificate', 'transcript', 'completion', 'qualification', 'roster', 'other')),
  description   TEXT CHECK (description IS NULL OR length(description) <= 500),
  -- What the malware scan said (ADR-0040, migration 042): clean; skipped, kept without a verdict; unrecorded, kept
  -- before verdicts were. The list is shared/attachments.ts SCAN_STATUSES.
  scan_status   TEXT NOT NULL DEFAULT 'unrecorded' CHECK (scan_status IN ('clean', 'skipped', 'unrecorded'))
);
CREATE INDEX IF NOT EXISTS idx_attachments_record ON attachments(record_table, record_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_attachments_live_digest ON attachments(record_table, record_id, sha256) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS audit_log (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  id         TEXT NOT NULL UNIQUE,
  actor_id   TEXT REFERENCES users(id),
  action     TEXT NOT NULL,
  entity     TEXT,
  entity_id  TEXT,
  subject_id TEXT REFERENCES users(id),
  unit_id    TEXT,
  detail     TEXT,
  ip         TEXT,
  at         TEXT NOT NULL,
  prev_hash  TEXT,
  entry_hash TEXT NOT NULL,
  -- The organization an entry belongs to, sealed into its hash when set. Entries from before organizations derive it from unit_id.
  org_id     TEXT,
  -- User activity, unit administration or enterprise administration (ADR-0013), sealed into its hash when set. Entries
  -- from before categories derive it from the action (shared/auditCatalog.ts). Migration 021 makes the log append-only.
  category   TEXT CHECK (category IS NULL OR category IN ('user', 'unit', 'enterprise'))
);
CREATE INDEX IF NOT EXISTS idx_audit_subject ON audit_log(subject_id, seq DESC);
CREATE INDEX IF NOT EXISTS idx_audit_unit ON audit_log(unit_id, seq DESC);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_log(actor_id, seq DESC);

CREATE TABLE IF NOT EXISTS notifications (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id),
  kind       TEXT NOT NULL,
  title      TEXT NOT NULL,
  message    TEXT,
  action_url TEXT,
  dedupe_key TEXT,
  read_at    TEXT,
  created_at TEXT NOT NULL,
  -- What a notice is about (ADR-0031, migration 038): its Unit Instance, the record or work case it names (so it
  -- is checked again when read, follows the record when it moves and goes when it is destroyed), who acted, and how many
  -- events one unread notice stands for when its kind coalesces (shared/notifications.ts). A coalescing notice names a
  -- record and has no dedupe key. Its indexes (idx_notifications_coalesce, _entity, _created) are migration 038's.
  org_id     TEXT,
  entity     TEXT,
  entity_id  TEXT CHECK ((entity IS NULL) = (entity_id IS NULL)),
  actor_id   TEXT REFERENCES users(id),
  count      INTEGER CHECK (count IS NULL OR (count >= 1 AND dedupe_key IS NULL AND entity IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_dedupe ON notifications(user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS maradmins (
  id           TEXT PRIMARY KEY,
  number       TEXT NOT NULL UNIQUE,
  title        TEXT NOT NULL,
  summary      TEXT NOT NULL,
  url          TEXT NOT NULL,
  tags         TEXT NOT NULL DEFAULT '[]',
  audience     TEXT NOT NULL DEFAULT '[]',
  published_at TEXT NOT NULL,
  source_hash  TEXT,
  fetched_at   TEXT NOT NULL,
  -- The message text and what was read from it (ADR-0068): from the feed's description, or the message's own page.
  body            TEXT,
  body_source     TEXT CHECK (body_source IS NULL OR body_source IN ('feed', 'page')),
  facts           TEXT,
  -- What cancelled it ("MARADMIN 612/26", "cancellation notice 026/26"), and when.
  cancelled_by    TEXT,
  cancelled_at    TEXT,
  text_checked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_maradmins_published ON maradmins(published_at DESC);

CREATE TABLE IF NOT EXISTS maradmin_user_state (
  user_id     TEXT NOT NULL REFERENCES users(id),
  maradmin_id TEXT NOT NULL REFERENCES maradmins(id),
  read_at     TEXT,
  saved_at    TEXT,
  PRIMARY KEY (user_id, maradmin_id)
);

CREATE TABLE IF NOT EXISTS ai_usage_daily (
  day               TEXT NOT NULL,
  user_id           TEXT NOT NULL REFERENCES users(id),
  workflow          TEXT NOT NULL,
  model             TEXT NOT NULL,
  requests          INTEGER NOT NULL DEFAULT 0,
  prompt_tokens     INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens      INTEGER NOT NULL DEFAULT 0,
  failures          INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, user_id, workflow, model)
);

CREATE TABLE IF NOT EXISTS email_log (
  id         TEXT PRIMARY KEY,
  user_id    TEXT REFERENCES users(id),
  to_address TEXT NOT NULL,
  kind       TEXT NOT NULL,
  subject    TEXT NOT NULL,
  status     TEXT NOT NULL,
  error      TEXT,
  created_at TEXT NOT NULL,
  -- The Unit Instance the mail was sent on behalf of (sign-in details, an invitation, a message to a unit); NULL for
  -- the account's own mail and Vantage's. A unit's support queue never sees what another Unit Instance sent (ADR-0013).
  org_id     TEXT
);
CREATE INDEX IF NOT EXISTS idx_email_log_created ON email_log(created_at DESC);

-- Direct delivery a receiver asked to retry later. The message is encrypted and removed once delivered or given up.
CREATE TABLE IF NOT EXISTS email_queue (
  id              TEXT PRIMARY KEY,
  log_id          TEXT REFERENCES email_log(id) ON DELETE SET NULL,
  to_address      TEXT NOT NULL,
  kind            TEXT NOT NULL,
  payload         TEXT NOT NULL,
  attempts        INTEGER NOT NULL DEFAULT 1,
  last_error      TEXT,
  next_attempt_at TEXT NOT NULL,
  expires_at      TEXT NOT NULL,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_email_queue_due ON email_queue(next_attempt_at);

CREATE TABLE IF NOT EXISTS source_files (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  unit_id      TEXT REFERENCES units(id),
  visibility   TEXT NOT NULL DEFAULT 'unit' CHECK (visibility IN ('private', 'unit')),
  filename     TEXT NOT NULL,
  content_type TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('xlsx', 'delimited')),
  byte_size    INTEGER NOT NULL,
  sha256       TEXT NOT NULL,
  scan_status  TEXT NOT NULL DEFAULT 'quarantined' CHECK (scan_status IN ('quarantined', 'clean', 'rejected', 'skipped')),
  scan_detail  TEXT,
  scanner      TEXT,
  scanned_at   TEXT,
  notes        TEXT NOT NULL DEFAULT '[]',
  content      BLOB NOT NULL,
  deleted_at   TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_source_files_user ON source_files(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_source_files_unit ON source_files(unit_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_source_files_sha ON source_files(sha256);

CREATE TABLE IF NOT EXISTS import_jobs (
  id              TEXT PRIMARY KEY,
  source_file_id  TEXT NOT NULL REFERENCES source_files(id),
  user_id         TEXT NOT NULL REFERENCES users(id),
  unit_id         TEXT REFERENCES units(id),
  visibility      TEXT NOT NULL DEFAULT 'unit' CHECK (visibility IN ('private', 'unit')),
  sheet_name      TEXT NOT NULL,
  header_row      INTEGER NOT NULL DEFAULT 1,
  mapping         TEXT NOT NULL DEFAULT '{}',
  key_columns     TEXT NOT NULL DEFAULT '[]',
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'failed', 'cancelled')),
  total_rows      INTEGER NOT NULL DEFAULT 0,
  processed_rows  INTEGER NOT NULL DEFAULT 0,
  inserted_rows   INTEGER NOT NULL DEFAULT 0,
  updated_rows    INTEGER NOT NULL DEFAULT 0,
  unchanged_rows  INTEGER NOT NULL DEFAULT 0,
  rejected_rows   INTEGER NOT NULL DEFAULT 0,
  rejections      TEXT NOT NULL DEFAULT '[]',
  error           TEXT,
  idempotency_key TEXT UNIQUE,
  started_at      TEXT,
  finished_at     TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_import_jobs_user ON import_jobs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_import_jobs_source ON import_jobs(source_file_id);

CREATE TABLE IF NOT EXISTS work_items (
  id              TEXT PRIMARY KEY,
  unit_id         TEXT REFERENCES units(id),
  owner_id        TEXT NOT NULL REFERENCES users(id),
  visibility      TEXT NOT NULL DEFAULT 'unit' CHECK (visibility IN ('private', 'unit')),
  source_file_id  TEXT REFERENCES source_files(id),
  import_job_id   TEXT REFERENCES import_jobs(id),
  natural_key     TEXT NOT NULL,
  row_hash        TEXT NOT NULL,
  source_row      INTEGER,
  title           TEXT NOT NULL,
  reference       TEXT,
  due_date        TEXT,
  amount          REAL,
  amount_type     TEXT,
  quantity        REAL,
  unit_label      TEXT,
  state           TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'in_progress', 'waiting', 'resolved', 'not_applicable')),
  data            TEXT NOT NULL DEFAULT '{}',
  claimed_by      TEXT REFERENCES users(id),
  claimed_at      TEXT,
  resolved_at     TEXT,
  source_changed_at TEXT,
  version         INTEGER NOT NULL DEFAULT 1,
  deleted_at      TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_work_items_key ON work_items(unit_id, natural_key) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_work_items_unit_state ON work_items(unit_id, state, due_date);
CREATE INDEX IF NOT EXISTS idx_work_items_claim ON work_items(claimed_by, state);
CREATE INDEX IF NOT EXISTS idx_work_items_source ON work_items(source_file_id);

CREATE TABLE IF NOT EXISTS work_actions (
  id              TEXT PRIMARY KEY,
  work_item_id    TEXT NOT NULL REFERENCES work_items(id),
  user_id         TEXT NOT NULL REFERENCES users(id),
  unit_id         TEXT REFERENCES units(id),
  kind            TEXT NOT NULL,
  note            TEXT,
  occurred_at     TEXT NOT NULL,
  -- the measurable outcome this action produced, if any
  quantity        REAL,
  unit_label      TEXT,
  dollar_amount   REAL,
  dollar_type     TEXT,
  -- the personal record drafted from this action, if the person kept it
  activity_id     TEXT REFERENCES activities(id),
  idempotency_key TEXT UNIQUE,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_work_actions_item ON work_actions(work_item_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_work_actions_user ON work_actions(user_id, occurred_at DESC);

-- A saved arrangement of the workbench: filters, sort, columns.
CREATE TABLE IF NOT EXISTS work_views (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id),
  unit_id    TEXT REFERENCES units(id),
  name       TEXT NOT NULL,
  shared     INTEGER NOT NULL DEFAULT 0,
  config     TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_work_views_user ON work_views(user_id);
CREATE INDEX IF NOT EXISTS idx_work_views_unit ON work_views(unit_id, shared);

CREATE TABLE IF NOT EXISTS report_drafts (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  subject_id   TEXT NOT NULL REFERENCES users(id),
  unit_id      TEXT REFERENCES units(id),
  visibility   TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unit')),
  title        TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end   TEXT NOT NULL,
  track        TEXT NOT NULL DEFAULT 'jepes',
  latest_revision INTEGER NOT NULL DEFAULT 0,
  version      INTEGER NOT NULL DEFAULT 1,
  deleted_at   TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_report_drafts_user ON report_drafts(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS report_revisions (
  id               TEXT PRIMARY KEY,
  report_id        TEXT NOT NULL REFERENCES report_drafts(id),
  revision         INTEGER NOT NULL,
  title            TEXT NOT NULL,
  period_start     TEXT NOT NULL,
  period_end       TEXT NOT NULL,
  sections         TEXT NOT NULL DEFAULT '[]',
  source_snapshots TEXT NOT NULL DEFAULT '[]',
  note             TEXT,
  created_by       TEXT NOT NULL REFERENCES users(id),
  created_at       TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_report_revisions_number ON report_revisions(report_id, revision);

CREATE TABLE IF NOT EXISTS contacts (
  id           TEXT PRIMARY KEY,
  owner_id     TEXT NOT NULL REFERENCES users(id),
  unit_id      TEXT REFERENCES units(id),
  visibility   TEXT NOT NULL DEFAULT 'unit' CHECK (visibility IN ('private', 'unit')),
  name         TEXT NOT NULL,
  email        TEXT,
  organization TEXT,
  role         TEXT,
  phone        TEXT,
  notes        TEXT,
  version      INTEGER NOT NULL DEFAULT 1,
  deleted_at   TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_contacts_unit ON contacts(unit_id, visibility);
CREATE INDEX IF NOT EXISTS idx_contacts_email ON contacts(email);

CREATE TABLE IF NOT EXISTS threads (
  id             TEXT PRIMARY KEY,
  owner_id       TEXT NOT NULL REFERENCES users(id),
  unit_id        TEXT REFERENCES units(id),
  visibility     TEXT NOT NULL DEFAULT 'unit' CHECK (visibility IN ('private', 'unit')),
  contact_id     TEXT REFERENCES contacts(id),
  subject        TEXT NOT NULL,
  state          TEXT NOT NULL DEFAULT 'draft'
                 CHECK (state IN ('draft', 'sent', 'awaiting_reply', 'response_received', 'ksd_received', 'resolved')),
  follow_up_at   TEXT,
  last_message_at TEXT,
  response_at    TEXT,
  ksd_at         TEXT,
  resolved_at    TEXT,
  provider       TEXT,
  provider_thread_id TEXT,
  connector_id   TEXT,
  version        INTEGER NOT NULL DEFAULT 1,
  deleted_at     TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_threads_unit ON threads(unit_id, state, follow_up_at);
CREATE INDEX IF NOT EXISTS idx_threads_owner ON threads(owner_id, state);
CREATE INDEX IF NOT EXISTS idx_threads_contact ON threads(contact_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_threads_provider ON threads(connector_id, provider_thread_id) WHERE provider_thread_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS thread_messages (
  id            TEXT PRIMARY KEY,
  thread_id     TEXT NOT NULL REFERENCES threads(id),
  direction     TEXT NOT NULL CHECK (direction IN ('outbound', 'inbound')),
  provider_message_id TEXT,
  connector_id  TEXT,
  source        TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'eml', 'graph')),
  from_name     TEXT,
  from_email    TEXT,
  to_emails     TEXT NOT NULL DEFAULT '[]',
  cc_emails     TEXT NOT NULL DEFAULT '[]',
  sent_at       TEXT,
  subject       TEXT,
  body_text     TEXT,
  body_html     TEXT,
  blocked_remote_images INTEGER NOT NULL DEFAULT 0,
  blocked_active_content INTEGER NOT NULL DEFAULT 0,
  attachments   TEXT NOT NULL DEFAULT '[]',
  created_by    TEXT REFERENCES users(id),
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_thread_messages_thread ON thread_messages(thread_id, sent_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_thread_messages_provider ON thread_messages(connector_id, provider_message_id) WHERE provider_message_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS thread_links (
  id           TEXT PRIMARY KEY,
  thread_id    TEXT NOT NULL REFERENCES threads(id),
  work_item_id TEXT NOT NULL REFERENCES work_items(id),
  created_by   TEXT NOT NULL REFERENCES users(id),
  created_at   TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_thread_links_pair ON thread_links(thread_id, work_item_id);
CREATE INDEX IF NOT EXISTS idx_thread_links_item ON thread_links(work_item_id);

CREATE TABLE IF NOT EXISTS connectors (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id),
  provider       TEXT NOT NULL,
  cloud          TEXT NOT NULL DEFAULT 'global',
  account_label  TEXT NOT NULL,
  access         TEXT NOT NULL DEFAULT 'read_only' CHECK (access IN ('read_only', 'read_write')),
  status         TEXT NOT NULL DEFAULT 'disconnected'
                 CHECK (status IN ('disconnected', 'needs_authorization', 'connected', 'error')),
  scopes         TEXT NOT NULL DEFAULT '[]',
  delta_token    TEXT,
  last_sync_at   TEXT,
  last_error     TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_connectors_user ON connectors(user_id, provider);

CREATE TABLE IF NOT EXISTS connector_auth_states (
  state_hash    TEXT PRIMARY KEY,
  connector_id  TEXT NOT NULL REFERENCES connectors(id) ON DELETE CASCADE,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  verifier_enc  TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  expires_at    TEXT NOT NULL,
  used_at       TEXT
);

-- An organization sign-in (OpenID Connect) in progress: hashes of its state and nonce and the sealed PKCE verifier,
-- for ten minutes, used once.
CREATE TABLE IF NOT EXISTS oidc_states (
  state_hash    TEXT PRIMARY KEY,
  nonce_hash    TEXT NOT NULL,
  verifier_enc  TEXT NOT NULL,
  face          TEXT NOT NULL CHECK (face IN ('app', 'console')),
  consented     INTEGER NOT NULL DEFAULT 0 CHECK (consented IN (0, 1)),
  return_to     TEXT,
  created_at    TEXT NOT NULL,
  expires_at    TEXT NOT NULL,
  used_at       TEXT
);

CREATE TABLE IF NOT EXISTS product_events (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  user_id      TEXT REFERENCES users(id),
  unit_id      TEXT,
  session_id   TEXT,
  -- the surface the event came from: 'client' or 'server'.
  origin       TEXT NOT NULL DEFAULT 'client' CHECK (origin IN ('client', 'server')),
  properties   TEXT NOT NULL DEFAULT '{}',
  form_ms          INTEGER,
  active_editor_ms INTEGER,
  confirmed_work_minutes REAL,
  occurred_at  TEXT NOT NULL,
  received_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_product_events_name ON product_events(name, occurred_at);
CREATE INDEX IF NOT EXISTS idx_product_events_user ON product_events(user_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_product_events_received ON product_events(received_at);

CREATE TABLE IF NOT EXISTS personnel_roster (
  org_id         TEXT NOT NULL,
  edipi          TEXT NOT NULL,
  last_name      TEXT NOT NULL,
  first_name     TEXT NOT NULL,
  middle_initial TEXT,
  rank_id        TEXT,
  mos            TEXT,
  eas            TEXT,
  unit_code      TEXT,
  billet         TEXT,
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'separated')),
  source         TEXT NOT NULL,
  row_hash       TEXT NOT NULL,
  synced_at      TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  -- Memberships the feed ended when it separated this person, restored if a later extract lists them as active.
  removed_units  TEXT,
  PRIMARY KEY (org_id, edipi)
);
CREATE INDEX IF NOT EXISTS idx_roster_status ON personnel_roster(status, unit_code);
CREATE INDEX IF NOT EXISTS idx_roster_name ON personnel_roster(last_name, first_name);

CREATE TABLE IF NOT EXISTS personnel_sync_runs (
  id          TEXT PRIMARY KEY,
  source      TEXT NOT NULL,
  actor_id    TEXT REFERENCES users(id),
  dry_run     INTEGER NOT NULL DEFAULT 0 CHECK (dry_run IN (0, 1)),
  rows_seen   INTEGER NOT NULL DEFAULT 0,
  created     INTEGER NOT NULL DEFAULT 0,
  updated     INTEGER NOT NULL DEFAULT 0,
  separated   INTEGER NOT NULL DEFAULT 0,
  conflicts   INTEGER NOT NULL DEFAULT 0,
  detail      TEXT NOT NULL DEFAULT '{}',
  at          TEXT NOT NULL,
  org_id      TEXT
);
CREATE INDEX IF NOT EXISTS idx_sync_runs_at ON personnel_sync_runs(at);

CREATE TABLE IF NOT EXISTS retention_schedules (
  id           TEXT PRIMARY KEY,
  org_id       TEXT NOT NULL,
  record_type  TEXT NOT NULL,
  retain_days  INTEGER NOT NULL CHECK (retain_days > 0),
  disposition  TEXT NOT NULL CHECK (disposition IN ('destroy', 'anonymize', 'review')),
  authority    TEXT,
  notes        TEXT,
  enabled      INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  UNIQUE (org_id, record_type)
);

CREATE TABLE IF NOT EXISTS legal_holds (
  id          TEXT PRIMARY KEY,
  scope       TEXT NOT NULL CHECK (scope IN ('instance', 'user', 'record_type')),
  subject_id  TEXT,
  record_type TEXT,
  reason      TEXT NOT NULL,
  placed_by   TEXT NOT NULL REFERENCES users(id),
  placed_at   TEXT NOT NULL,
  released_by TEXT REFERENCES users(id),
  released_at TEXT,
  -- The organization a hold belongs to. A hold with no organization is the platform's, and covers every organization.
  org_id      TEXT
);
CREATE INDEX IF NOT EXISTS idx_holds_open ON legal_holds(released_at, scope);

CREATE TABLE IF NOT EXISTS disposition_runs (
  id          TEXT PRIMARY KEY,
  actor_id    TEXT REFERENCES users(id),
  dry_run     INTEGER NOT NULL DEFAULT 0 CHECK (dry_run IN (0, 1)),
  record_type TEXT NOT NULL,
  disposition TEXT NOT NULL,
  eligible    INTEGER NOT NULL DEFAULT 0,
  acted       INTEGER NOT NULL DEFAULT 0,
  held        INTEGER NOT NULL DEFAULT 0,
  detail      TEXT,
  at          TEXT NOT NULL,
  org_id      TEXT
);
CREATE INDEX IF NOT EXISTS idx_disposition_at ON disposition_runs(at);

CREATE TABLE IF NOT EXISTS comments (
  id           TEXT PRIMARY KEY,
  record_table TEXT NOT NULL,
  record_id    TEXT NOT NULL,
  author_id    TEXT NOT NULL REFERENCES users(id),
  unit_id      TEXT REFERENCES units(id),
  body         TEXT NOT NULL,
  mentions     TEXT NOT NULL DEFAULT '[]',
  edited_at    TEXT,
  deleted_at   TEXT,
  created_at   TEXT NOT NULL,
  -- Workflow messages (ADR-0031, migration 038). A comment, a request (a question or a review request) to one
  -- named person, the answer to one, or the note an assignment carries. A request stands open until it is answered,
  -- withdrawn or closed by its workflow; an answer is on its request's record (comments_reply_same_record). A comment said
  -- on a counseling before it was final stays between its counselor and its Marine (private). Its index
  -- (idx_comments_addressee) is migration 038's.
  kind         TEXT NOT NULL DEFAULT 'comment' CHECK (kind IN ('comment', 'review_request', 'clarification_request', 'answer', 'assignment_note')),
  addressee_id TEXT REFERENCES users(id),
  state        TEXT CHECK ((state IS NULL) = (kind NOT IN ('review_request', 'clarification_request'))
                      AND (state IS NULL OR state IN ('open', 'answered', 'looks_right', 'needs_changes', 'withdrawn', 'closed'))
                      AND (kind NOT IN ('review_request', 'clarification_request') OR addressee_id IS NOT NULL)),
  reply_to     TEXT CHECK ((reply_to IS NULL) = (kind <> 'answer')),
  closed_by    TEXT REFERENCES users(id),
  closed_at    TEXT CHECK ((closed_at IS NULL) = (state IS NULL OR state = 'open')),
  private      INTEGER NOT NULL DEFAULT 0 CHECK (private IN (0, 1))
);
CREATE INDEX IF NOT EXISTS idx_comments_record ON comments(record_table, record_id, created_at);
CREATE INDEX IF NOT EXISTS idx_comments_author ON comments(author_id, created_at DESC);

CREATE TABLE IF NOT EXISTS unit_invites (
  id          TEXT PRIMARY KEY,
  unit_id     TEXT NOT NULL REFERENCES units(id),
  code_hash   TEXT NOT NULL UNIQUE,
  code_hint   TEXT NOT NULL,
  created_by  TEXT NOT NULL REFERENCES users(id),
  -- the role a joiner receives. NULL means the unit's default role.
  role_id     TEXT REFERENCES roles(id),
  note        TEXT,
  max_uses    INTEGER,
  uses        INTEGER NOT NULL DEFAULT 0,
  expires_at  TEXT,
  revoked_at  TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_unit_invites_unit ON unit_invites(unit_id, revoked_at);

CREATE TABLE IF NOT EXISTS unit_invite_uses (
  id         TEXT PRIMARY KEY,
  invite_id  TEXT NOT NULL REFERENCES unit_invites(id),
  user_id    TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_unit_invite_uses_invite ON unit_invite_uses(invite_id);

CREATE TABLE IF NOT EXISTS support_tickets (
  id              TEXT PRIMARY KEY,
  requester_id    TEXT REFERENCES users(id),
  requester_email TEXT,
  requester_name  TEXT,
  unit_id         TEXT REFERENCES units(id),
  subject         TEXT NOT NULL,
  category        TEXT NOT NULL DEFAULT 'other',
  state           TEXT NOT NULL DEFAULT 'open'
                  CHECK (state IN ('open', 'in_progress', 'waiting_on_requester', 'resolved', 'closed')),
  priority        TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  assigned_to     TEXT REFERENCES users(id),
  resolved_at     TEXT,
  closed_at       TEXT,
  version         INTEGER NOT NULL DEFAULT 1,
  deleted_at      TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_support_state ON support_tickets(state, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_requester ON support_tickets(requester_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_assigned ON support_tickets(assigned_to, state);

CREATE TABLE IF NOT EXISTS support_messages (
  id         TEXT PRIMARY KEY,
  ticket_id  TEXT NOT NULL REFERENCES support_tickets(id),
  author_id  TEXT REFERENCES users(id),
  body       TEXT NOT NULL,
  internal   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_support_messages_ticket ON support_messages(ticket_id, created_at);

CREATE TABLE IF NOT EXISTS demo_workspaces (
  id               TEXT PRIMARY KEY,
  unit_id          TEXT NOT NULL REFERENCES units(id),
  persona_user_id  TEXT NOT NULL REFERENCES users(id),
  leader_user_id   TEXT NOT NULL REFERENCES users(id),
  created_at       TEXT NOT NULL,
  last_used_at     TEXT NOT NULL,
  expires_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_demo_workspaces_expiry ON demo_workspaces(expires_at);

-- A demonstration instance (ADR-0076): a Unit Instance of invented people, work and records, for showing Vantage to
-- people whose ordinary accounts a Vantage Administrator adds to it, each until a date. Like every Unit Instance it is
-- walled off from the others; its invented people never sign in. A fresh copy archives it and starts another with the
-- same people (replaced_by), so nothing is ever deleted from a trail.
CREATE TABLE IF NOT EXISTS demo_instances (
  org_id      TEXT PRIMARY KEY REFERENCES organizations(id),
  created_by  TEXT REFERENCES users(id),
  created_at  TEXT NOT NULL,
  replaced_by TEXT REFERENCES organizations(id),
  replaced_at TEXT
);
-- Who is in a demonstration instance: the invented people its data was made with, and the accounts added to see it,
-- with the Unit Instance role they were given (role), whether they lead its top unit too (leads), and until when.
CREATE TABLE IF NOT EXISTS demo_people (
  org_id    TEXT NOT NULL REFERENCES demo_instances(org_id),
  user_id   TEXT NOT NULL REFERENCES users(id),
  kind      TEXT NOT NULL CHECK (kind IN ('invented', 'added')),
  role      TEXT CHECK (role IS NULL OR role IN ('owner', 'admin')),
  leads     INTEGER NOT NULL DEFAULT 0 CHECK (leads IN (0, 1)),
  added_by  TEXT REFERENCES users(id),
  added_at  TEXT NOT NULL,
  until     TEXT,
  ended_at  TEXT,
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_demo_people_user ON demo_people(user_id);

CREATE TABLE IF NOT EXISTS work_events (
  id              TEXT PRIMARY KEY,
  work_item_id    TEXT NOT NULL REFERENCES work_items(id),
  unit_id         TEXT REFERENCES units(id),
  actor_id        TEXT REFERENCES users(id),
  kind            TEXT NOT NULL,
  step            TEXT,
  subject_id      TEXT REFERENCES users(id),
  body            TEXT NOT NULL DEFAULT '{}',
  supersedes_id   TEXT REFERENCES work_events(id),
  correlation_id  TEXT,
  idempotency_key TEXT UNIQUE,
  occurred_at     TEXT NOT NULL,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_work_events_item ON work_events(work_item_id, created_at);
CREATE INDEX IF NOT EXISTS idx_work_events_actor ON work_events(actor_id, kind, occurred_at);
CREATE INDEX IF NOT EXISTS idx_work_events_unit ON work_events(unit_id, kind, occurred_at);
CREATE INDEX IF NOT EXISTS idx_work_events_supersedes ON work_events(supersedes_id) WHERE supersedes_id IS NOT NULL;
CREATE TRIGGER IF NOT EXISTS work_events_append_only_update
BEFORE UPDATE ON work_events
BEGIN
  SELECT RAISE(ABORT, 'work_events is append-only; record a correction instead');
END;
CREATE TRIGGER IF NOT EXISTS work_events_append_only_delete
BEFORE DELETE ON work_events
FOR EACH ROW WHEN COALESCE((SELECT value FROM meta WHERE key = 'demo_database'), '0') <> '1'
BEGIN
  SELECT RAISE(ABORT, 'work_events is append-only; record a correction instead');
END;

CREATE TABLE IF NOT EXISTS work_event_seals (
  event_id      TEXT PRIMARY KEY REFERENCES work_events(id),
  work_item_id  TEXT NOT NULL REFERENCES work_items(id),
  seq           INTEGER NOT NULL,
  prev_hash     TEXT,
  entry_hash    TEXT NOT NULL,
  sealed_at     TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_work_event_seals_item ON work_event_seals(work_item_id, seq);
CREATE TRIGGER IF NOT EXISTS work_event_seals_append_only_update
BEFORE UPDATE ON work_event_seals
BEGIN
  SELECT RAISE(ABORT, 'work_event_seals is append-only');
END;
CREATE TRIGGER IF NOT EXISTS work_event_seals_append_only_delete
BEFORE DELETE ON work_event_seals
FOR EACH ROW WHEN COALESCE((SELECT value FROM meta WHERE key = 'demo_database'), '0') <> '1'
BEGIN
  SELECT RAISE(ABORT, 'work_event_seals is append-only');
END;
CREATE TABLE IF NOT EXISTS work_event_heads (
  work_item_id  TEXT PRIMARY KEY REFERENCES work_items(id),
  hash          TEXT NOT NULL,
  count         INTEGER NOT NULL,
  mac           TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS record_drafts (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id),
  work_item_id   TEXT REFERENCES work_items(id),
  title          TEXT NOT NULL,
  facts          TEXT NOT NULL DEFAULT '[]',
  wording        TEXT NOT NULL DEFAULT '',
  wording_source TEXT NOT NULL DEFAULT 'template' CHECK (wording_source IN ('template', 'ai', 'person')),
  activity_id    TEXT REFERENCES activities(id),
  version        INTEGER NOT NULL DEFAULT 1,
  deleted_at     TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_record_drafts_user ON record_drafts(user_id, updated_at DESC);

-- A form its author saved to finish later (ADR-0030, migration 037): a goal, an award (their own, or one they recommend a
-- Marine for), a training entry, a task, or a change to a Marine's assignment. It is not a record: nothing counts it,
-- nobody else reads it, and nothing is told of it. Sent, it goes through its kind's own route, which removes it in the
-- same transaction; it is also removed when discarded, or 90 days after it was last saved. A legal hold on its author,
-- on its Marine or on the instance keeps it: discarded or sent while held, it is hidden (deleted_at) and removed once the
-- hold is released. subject_id and unit_id name the Marine and the unit for the two kinds that are about someone else,
-- checked when it is saved (subject_label is how that Marine was named then).
CREATE TABLE IF NOT EXISTS form_drafts (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id),
  kind          TEXT NOT NULL CHECK (kind IN ('goal', 'award', 'training', 'task', 'personnel_change')),
  subject_id    TEXT REFERENCES users(id),
  subject_label TEXT CHECK (subject_label IS NULL OR length(subject_label) <= 200),
  unit_id       TEXT REFERENCES units(id),
  title         TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  payload       TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload) AND json_type(payload) = 'object' AND length(CAST(payload AS BLOB)) <= 32768),
  version       INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  deleted_at    TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  CHECK ((subject_id IS NULL) = (unit_id IS NULL)),
  CHECK (subject_id IS NULL OR (kind IN ('award', 'personnel_change') AND subject_id <> user_id)),
  CHECK (kind <> 'personnel_change' OR subject_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_form_drafts_user ON form_drafts(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_form_drafts_saved ON form_drafts(updated_at);

-- An entry its owner moved from one record type to another (ADR-0015): an activity that was an award, a course or a duty
-- (ADR-0023), or back. The row as it stood before the move is kept whole in snapshot, so nothing the new type has no field for is lost,
-- and an undo puts it back exactly. Its rows go when the record they lead to is destroyed.
CREATE TABLE IF NOT EXISTS record_lineage (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id),
  -- The unit the entry sat in when it moved, so the move is in that Unit Instance's trail and archive.
  unit_id     TEXT REFERENCES units(id),
  from_table  TEXT NOT NULL CHECK (from_table IN ('activities', 'awards', 'trainings', 'duties')),
  from_id     TEXT NOT NULL,
  to_table    TEXT NOT NULL CHECK (to_table IN ('activities', 'awards', 'trainings', 'duties')),
  to_id       TEXT NOT NULL,
  snapshot    TEXT NOT NULL,
  method      TEXT NOT NULL CHECK (method IN ('move', 'undo')),
  reason      TEXT,
  moved_by    TEXT NOT NULL REFERENCES users(id),
  at          TEXT NOT NULL,
  -- When a legal hold kept this row although its record was destroyed or anonymized: evidence only from then on, never
  -- shown or undone, and let go at the first recycle-bin purge once no hold covers it.
  kept_for_hold_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_record_lineage_to ON record_lineage(to_table, to_id, at);
CREATE INDEX IF NOT EXISTS idx_record_lineage_from ON record_lineage(from_table, from_id);
CREATE INDEX IF NOT EXISTS idx_record_lineage_user ON record_lineage(user_id, at);

CREATE TABLE IF NOT EXISTS career_steps (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id),
  title           TEXT NOT NULL,
  category        TEXT NOT NULL DEFAULT 'military' CHECK (category IN ('pme', 'military', 'certification', 'education', 'skill', 'civilian', 'evaluation')),
  status          TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'in_progress', 'done', 'dropped')),
  due_date        TEXT,
  notes           TEXT,
  source_label    TEXT,
  source_url      TEXT,
  source_checked_on TEXT,
  version         INTEGER NOT NULL DEFAULT 1,
  deleted_at      TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_career_steps_user ON career_steps(user_id, status, due_date);

-- The fitness reports a Marine received, as they copy them off their Master Brief Sheet (ADR-0047, migration 045): the
-- period, occasion and type, the grade, how the Marine names the reporting senior, the fourteen marks (A to G, or H where
-- not observed) or the RPT Avg as printed, and the RS profile's figures. Vantage works each report's standing from these;
-- nothing worked is stored. Private to the Marine; a leader who sees readiness reads the ones the Marine shares.
CREATE TABLE IF NOT EXISTS fitness_reports (
  id                    TEXT PRIMARY KEY,
  user_id               TEXT NOT NULL REFERENCES users(id),
  period_from           TEXT NOT NULL CHECK (period_from GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  period_to             TEXT NOT NULL CHECK (period_to GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND period_to >= period_from),
  occasion              TEXT NOT NULL CHECK (occasion IN ('AN', 'CH', 'TR', 'CD', 'GC', 'DC', 'TD', 'FD', 'EN', 'CS', 'SA', 'RT')),
  report_type           TEXT NOT NULL DEFAULT 'observed' CHECK (report_type IN ('observed', 'not_observed', 'extended', 'academic')),
  grade                 TEXT NOT NULL CHECK (grade GLOB 'E-[5-9]' OR grade GLOB 'W-[1-5]' OR grade GLOB 'O-[1-9]' OR grade = 'O-10'),
  rs_label              TEXT CHECK (rs_label IS NULL OR length(rs_label) <= 80),
  marks                 TEXT CHECK (marks IS NULL OR (length(marks) = 14 AND marks NOT GLOB '*[^A-H]*')),
  rpt_avg               REAL CHECK (rpt_avg IS NULL OR rpt_avg BETWEEN 1 AND 7),
  rs_avg                REAL CHECK (rs_avg IS NULL OR rs_avg BETWEEN 1 AND 7),
  rs_high               REAL CHECK (rs_high IS NULL OR rs_high BETWEEN 1 AND 7),
  reports_at_processing INTEGER CHECK (reports_at_processing IS NULL OR reports_at_processing BETWEEN 1 AND 9999),
  reports_cumulative    INTEGER CHECK (reports_cumulative IS NULL OR reports_cumulative BETWEEN 1 AND 9999),
  rv_at_processing      REAL CHECK (rv_at_processing IS NULL OR rv_at_processing BETWEEN 80 AND 100),
  cum_rv_printed        REAL CHECK (cum_rv_printed IS NULL OR cum_rv_printed BETWEEN 80 AND 100),
  shared                INTEGER NOT NULL DEFAULT 0 CHECK (shared IN (0, 1)),
  version               INTEGER NOT NULL DEFAULT 1,
  deleted_at            TEXT,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL,
  CHECK (rs_high IS NULL OR rs_avg IS NULL OR rs_high >= rs_avg),
  CHECK (reports_cumulative IS NULL OR reports_at_processing IS NULL OR reports_cumulative >= reports_at_processing)
);
CREATE INDEX IF NOT EXISTS idx_fitness_reports_user ON fitness_reports(user_id, period_to);

CREATE TABLE IF NOT EXISTS career_profiles (
  user_id            TEXT PRIMARY KEY REFERENCES users(id),
  military_goal      TEXT,
  civilian_interests TEXT,
  updated_at         TEXT NOT NULL
);

-- A person's import of their own records (ADR-0019, migration 027): the file they uploaded, held until they import it or
-- cancel (a day at most), what they chose on the way, and what it did. The file's bytes go when it is imported, cancelled
-- or left, and what they chose goes with one cancelled or left; the row stays as the record of the import, and is the
-- undo's.
CREATE TABLE IF NOT EXISTS record_imports (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  status       TEXT NOT NULL CHECK (status IN ('staged', 'imported', 'undone', 'cancelled', 'expired')),
  source_kind  TEXT NOT NULL CHECK (source_kind IN ('vantage_json', 'vantage_zip', 'csv', 'xlsx')),
  filename     TEXT,
  size_bytes   INTEGER NOT NULL,
  sha256       TEXT NOT NULL,
  content      BLOB,
  -- What the person chose: each sheet's record type and columns, each row in or out, corrections, placement, profile.
  plan         TEXT NOT NULL DEFAULT '{}',
  -- What the import would do as last reviewed, and what it did.
  review       TEXT,
  results      TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  committed_at TEXT,
  undone_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_record_imports_user ON record_imports(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_record_imports_staged ON record_imports(status, created_at);

-- Each thing an import wrote: a record it created, or updated (with what it said before), a file it attached, a profile
-- field it set. A record's page says it was imported, and from what; the undo removes or puts back only what is unchanged.
CREATE TABLE IF NOT EXISTS record_import_origins (
  id            TEXT PRIMARY KEY,
  import_id     TEXT NOT NULL REFERENCES record_imports(id),
  user_id       TEXT NOT NULL REFERENCES users(id),
  record_table  TEXT NOT NULL,
  record_id     TEXT NOT NULL,
  action        TEXT NOT NULL CHECK (action IN ('created', 'updated', 'attached', 'profile')),
  -- The record's id in the file it came from, and where in the file: never trusted to name a record here.
  source_id     TEXT,
  source_ref    TEXT,
  -- Who the file says wrote it, when not the person: a counselor, a leader who recommended an award. A name, never an id.
  author        TEXT,
  before        TEXT,
  version_after INTEGER,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_record_import_origins_record ON record_import_origins(record_table, record_id);
CREATE INDEX IF NOT EXISTS idx_record_import_origins_source ON record_import_origins(user_id, record_table, source_id);
CREATE INDEX IF NOT EXISTS idx_record_import_origins_import ON record_import_origins(import_id);

-- A saved report (ADR-0020, migration 028): the report and the choices it runs with, kept under a name, never its data.
-- Private to its owner, or shared with a unit they belong to; shared, it names no Marine. Running it decides again who
-- may see what, as running it fresh would.
CREATE TABLE IF NOT EXISTS report_definitions (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id),
  unit_id     TEXT REFERENCES units(id),
  visibility  TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unit')),
  name        TEXT NOT NULL,
  type        TEXT NOT NULL,
  params      TEXT NOT NULL DEFAULT '{}',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  CHECK (visibility = 'private' OR unit_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_report_definitions_user ON report_definitions(user_id, name);
CREATE INDEX IF NOT EXISTS idx_report_definitions_unit ON report_definitions(unit_id, visibility);

-- Organizations: the tenants of the central service (ADR-0006). Each owns a tree of units rooted at root_unit_id.
CREATE TABLE IF NOT EXISTS organizations (
  id               TEXT PRIMARY KEY,
  slug             TEXT NOT NULL UNIQUE,
  name             TEXT NOT NULL,
  short_name       TEXT,
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'archived')),
  root_unit_id     TEXT REFERENCES units(id),
  settings         TEXT NOT NULL DEFAULT '{}',
  created_by       TEXT REFERENCES users(id),
  suspended_reason TEXT,
  suspended_at     TEXT,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);

-- Vantage staff. Platform roles run the service; they confer nothing inside any organization.
CREATE TABLE IF NOT EXISTS platform_roles (
  user_id    TEXT NOT NULL REFERENCES users(id),
  role       TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'support', 'auditor')),
  granted_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, role)
);

-- An organization's owners, administrators, records officers and auditors.
CREATE TABLE IF NOT EXISTS org_roles (
  org_id     TEXT NOT NULL REFERENCES organizations(id),
  user_id    TEXT NOT NULL REFERENCES users(id),
  role       TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'records', 'auditor')),
  granted_by TEXT REFERENCES users(id),
  expires_at TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (org_id, user_id, role)
);
CREATE INDEX IF NOT EXISTS idx_org_roles_user ON org_roles(user_id);

-- Vantage access: the only way staff read an organization's data. Time-limited, read-only, approved by its owners.
CREATE TABLE IF NOT EXISTS access_grants (
  id            TEXT PRIMARY KEY,
  org_id        TEXT NOT NULL REFERENCES organizations(id),
  staff_user_id TEXT NOT NULL REFERENCES users(id),
  reason        TEXT NOT NULL,
  minutes       INTEGER NOT NULL CHECK (minutes BETWEEN 15 AND 1440),
  status        TEXT NOT NULL CHECK (status IN ('pending', 'active', 'denied', 'revoked', 'expired', 'ended', 'withdrawn')),
  requested_at  TEXT NOT NULL,
  decided_by    TEXT REFERENCES users(id),
  decided_at    TEXT,
  decision_note TEXT,
  starts_at     TEXT,
  expires_at    TEXT,
  ended_at      TEXT,
  ended_by      TEXT REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_access_grants_org ON access_grants(org_id, status);
CREATE INDEX IF NOT EXISTS idx_access_grants_staff ON access_grants(staff_user_id, status);

-- Unit configuration (ADR-0012): what a Unit Instance sets for itself, within the limits Vantage sets for every one. None
-- of it is a Marine's record. A row names one unit of its own Unit Instance, or none for all of its units; the database
-- refuses a unit from another (instanceBoundaryTriggers). Rows are retired, never deleted, so the audit trail's
-- references still resolve.

-- The billets a Unit Instance staffs. A member's billet stays the text on their membership; this is the list it is
-- chosen from, and what shows a billet as vacant.
CREATE TABLE IF NOT EXISTS unit_billets (
  id          TEXT PRIMARY KEY,
  org_id      TEXT NOT NULL REFERENCES organizations(id),
  unit_id     TEXT REFERENCES units(id),
  title       TEXT NOT NULL,
  code        TEXT,
  description TEXT,
  active      INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by  TEXT REFERENCES users(id),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_unit_billets_org ON unit_billets(org_id, active);
CREATE UNIQUE INDEX IF NOT EXISTS idx_unit_billets_title ON unit_billets(org_id, COALESCE(unit_id, ''), lower(title)) WHERE active = 1;

-- The kinds of duty a Unit Instance stands (ADR-0012). Duty is recorded against them (duties, ADR-0023).
CREATE TABLE IF NOT EXISTS duty_types (
  id          TEXT PRIMARY KEY,
  org_id      TEXT NOT NULL REFERENCES organizations(id),
  code        TEXT NOT NULL,
  name        TEXT NOT NULL,
  description TEXT,
  active      INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by  TEXT REFERENCES users(id),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  UNIQUE (org_id, code)
);

-- The training a Unit Instance requires of its Marines: in one unit and the units beneath it, or in all of them.
CREATE TABLE IF NOT EXISTS training_requirements (
  id              TEXT PRIMARY KEY,
  org_id          TEXT NOT NULL REFERENCES organizations(id),
  unit_id         TEXT REFERENCES units(id),
  title           TEXT NOT NULL,
  type            TEXT NOT NULL CHECK (type IN ('pme', 'course', 'qualification', 'certification', 'education', 'skill', 'training')),
  course_code     TEXT,
  interval_months INTEGER CHECK (interval_months IS NULL OR interval_months BETWEEN 1 AND 120),
  description     TEXT,
  active          INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by      TEXT REFERENCES users(id),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_training_requirements_org ON training_requirements(org_id, active);
CREATE UNIQUE INDEX IF NOT EXISTS idx_training_requirements_title ON training_requirements(org_id, COALESCE(unit_id, ''), lower(title)) WHERE active = 1;

-- How a Unit Instance scores duty (ADR-0012): a version with the day it takes effect, published once and never
-- changed. A duty is scored under the version in force on its day, so a new version never rescores earlier duty. A
-- version that has not taken effect may be withdrawn, and stays on the record as withdrawn. `policy` is the JSON of
-- shared/dutyScoring.ts ScoringPolicyContent: rules by duty type id, multipliers by condition, and how they combine.
CREATE TABLE IF NOT EXISTS duty_scoring_policies (
  id             TEXT PRIMARY KEY,
  org_id         TEXT NOT NULL REFERENCES organizations(id),
  version        INTEGER NOT NULL CHECK (version >= 1),
  effective_from TEXT NOT NULL,
  policy         TEXT NOT NULL,
  note           TEXT NOT NULL,
  created_by     TEXT REFERENCES users(id),
  created_at     TEXT NOT NULL,
  withdrawn_at   TEXT,
  withdrawn_by   TEXT REFERENCES users(id),
  UNIQUE (org_id, version)
);
CREATE INDEX IF NOT EXISTS idx_duty_scoring_policies_org ON duty_scoring_policies(org_id, effective_from);
CREATE TRIGGER IF NOT EXISTS duty_scoring_policies_published BEFORE UPDATE OF id, org_id, version, effective_from, policy, note, created_by, created_at ON duty_scoring_policies FOR EACH ROW
BEGIN SELECT RAISE(ABORT, 'a published duty scoring policy is never changed: publish a new version'); END;
CREATE TRIGGER IF NOT EXISTS duty_scoring_policies_withdrawn BEFORE UPDATE OF withdrawn_at, withdrawn_by ON duty_scoring_policies FOR EACH ROW WHEN OLD.withdrawn_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'a withdrawn duty scoring policy stays withdrawn'); END;
-- A version that has taken effect is never withdrawn. The service judges the day in the deployment's time zone; this
-- judges it in UTC, a day behind at worst, so it never refuses a withdrawal the service allows.
CREATE TRIGGER IF NOT EXISTS duty_scoring_policies_in_force BEFORE UPDATE OF withdrawn_at ON duty_scoring_policies FOR EACH ROW
  WHEN OLD.withdrawn_at IS NULL AND NEW.withdrawn_at IS NOT NULL AND OLD.effective_from < date('now')
BEGIN SELECT RAISE(ABORT, 'a duty scoring policy that has taken effect is never withdrawn: publish a new version'); END;
-- Versions not withdrawn take effect in the order they were published. Checked against every such version, higher or
-- lower, so rows loaded in any order (an archive restore) are held to it as well as a new one.
CREATE TRIGGER IF NOT EXISTS duty_scoring_policies_order BEFORE INSERT ON duty_scoring_policies FOR EACH ROW
  WHEN NEW.withdrawn_at IS NULL AND EXISTS (SELECT 1 FROM duty_scoring_policies p WHERE p.org_id = NEW.org_id AND p.withdrawn_at IS NULL
    AND ((p.version < NEW.version AND p.effective_from >= NEW.effective_from) OR (p.version > NEW.version AND p.effective_from <= NEW.effective_from)))
BEGIN SELECT RAISE(ABORT, 'duty scoring versions take effect in order: a new version takes effect after every version not withdrawn'); END;

-- A duty a Marine stood (ADR-0023): one of its Unit Instance's duty types, in one of its units, from a start day
-- and time to an end day and time. Duty is stood for a unit, so it is never a private note. Its hours, duty days,
-- overnight and multi-day are worked out by the server from its start and end; its conditions are the scoring conditions
-- it was stood under (weekend and overnight worked out, the rest claimed by whoever recorded it). It is scored under the
-- version in force on its first day, kept with it (scoring_policy_id, scoring_version, calculated_points and how they
-- were reached, scoring_basis), so a later version never rescores it. recorded_by is whoever submitted it: the Marine,
-- or a leader recording it for them. A duty is recorded as pending and counts once a reviewer approves it
-- (ADR-0024): the review columns hold the decision in force, the checks below keep it whole, and duty_reviews holds every
-- decision there has been. The unit, type and version are one Unit Instance's (instanceBoundaryTriggers).
CREATE TABLE IF NOT EXISTS duties (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id),
  unit_id           TEXT NOT NULL REFERENCES units(id),
  visibility        TEXT NOT NULL DEFAULT 'unit' CHECK (visibility = 'unit'),
  duty_type_id      TEXT NOT NULL REFERENCES duty_types(id),
  title             TEXT,
  location          TEXT,
  date              TEXT NOT NULL,
  start_time        TEXT NOT NULL CHECK (start_time GLOB '[01][0-9]:[0-5][0-9]' OR start_time GLOB '2[0-3]:[0-5][0-9]'),
  end_date          TEXT NOT NULL,
  end_time          TEXT NOT NULL CHECK (end_time GLOB '[01][0-9]:[0-5][0-9]' OR end_time GLOB '2[0-3]:[0-5][0-9]'),
  hours             REAL NOT NULL CHECK (hours > 0 AND hours <= 720),
  days              INTEGER NOT NULL CHECK (days >= 1 AND days <= 30),
  overnight         INTEGER NOT NULL DEFAULT 0 CHECK (overnight IN (0, 1)),
  multi_day         INTEGER NOT NULL DEFAULT 0 CHECK (multi_day IN (0, 1)),
  conditions        TEXT NOT NULL DEFAULT '[]',
  notes             TEXT,
  recorded_by       TEXT REFERENCES users(id),
  submitted_at      TEXT NOT NULL,
  approval_status   TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'returned', 'rejected')),
  reviewed_by       TEXT REFERENCES users(id),
  reviewed_at       TEXT,
  review_reason     TEXT,
  approved_points   REAL CHECK (approved_points IS NULL OR approved_points >= 0),
  scoring_policy_id TEXT REFERENCES duty_scoring_policies(id),
  scoring_version   INTEGER,
  calculated_points REAL CHECK (calculated_points IS NULL OR calculated_points >= 0),
  scoring_basis     TEXT,
  version           INTEGER NOT NULL DEFAULT 1,
  frozen_at         TEXT,
  deleted_at        TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  -- Approved points set apart from the calculated ones (ADR-0024): why, by whom and when. Whole or absent, and
  -- only on an approved duty. Last in the table, where migration 032 adds the three to a database that had the table
  -- before them, with the same check.
  points_override_reason TEXT,
  points_overridden_by   TEXT REFERENCES users(id),
  points_overridden_at   TEXT CHECK ((points_overridden_at IS NULL) = (points_overridden_by IS NULL) AND (points_overridden_at IS NULL) = (points_override_reason IS NULL) AND (points_overridden_at IS NULL OR approval_status = 'approved')),
  -- A decision names who made it and when; points are approved only on an approved duty; a return or rejection says why.
  CHECK (approval_status = 'pending' OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)),
  CHECK (approved_points IS NULL OR approval_status = 'approved'),
  CHECK (approval_status NOT IN ('returned', 'rejected') OR review_reason IS NOT NULL),
  -- Scored under a version means both its id and its number.
  CHECK ((scoring_policy_id IS NULL) = (scoring_version IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_duties_user ON duties(user_id, date);
CREATE INDEX IF NOT EXISTS idx_duties_unit ON duties(unit_id, visibility, date);
CREATE INDEX IF NOT EXISTS idx_duties_type ON duties(duty_type_id);
CREATE INDEX IF NOT EXISTS idx_duties_recorder ON duties(recorded_by);
CREATE INDEX IF NOT EXISTS idx_duties_review ON duties(unit_id, approval_status, submitted_at);

-- A duty's review history (ADR-0024): each decision, each change to its approved points and each time it went
-- back for review, with who did it, when, why, and the points as they stood: what the scoring gave and what counted
-- after. Written with the change it records and kept as written; only its reason is ever changed, to the retention
-- notice when a schedule anonymizes the duty. It goes when its duty is destroyed.
CREATE TABLE IF NOT EXISTS duty_reviews (
  id                TEXT PRIMARY KEY,
  duty_id           TEXT NOT NULL REFERENCES duties(id) ON DELETE CASCADE,
  -- The unit the duty stood in when this happened.
  unit_id           TEXT NOT NULL REFERENCES units(id),
  actor_id          TEXT NOT NULL REFERENCES users(id),
  event             TEXT NOT NULL CHECK (event IN ('approved', 'returned', 'rejected', 'resubmitted', 'reopened', 'points_changed')),
  from_status       TEXT NOT NULL CHECK (from_status IN ('pending', 'approved', 'returned', 'rejected')),
  to_status         TEXT NOT NULL CHECK (to_status IN ('pending', 'approved', 'returned', 'rejected')),
  reason            TEXT,
  calculated_points REAL,
  approved_points   REAL CHECK (approved_points IS NULL OR approved_points >= 0),
  scoring_version   INTEGER,
  -- Its approved points were set apart from the calculated ones here.
  override          INTEGER NOT NULL DEFAULT 0 CHECK (override IN (0, 1)),
  -- Its own Marine did it: a self-approval, or sending it back for review.
  by_owner          INTEGER NOT NULL DEFAULT 0 CHECK (by_owner IN (0, 1)),
  created_at        TEXT NOT NULL,
  -- A return, a rejection, a reopening and a change of points say why, and so does an override at approval.
  CHECK (event NOT IN ('returned', 'rejected', 'reopened', 'points_changed') OR reason IS NOT NULL),
  CHECK (override = 0 OR reason IS NOT NULL),
  -- Points count only on an approved duty, and an override is points.
  CHECK (approved_points IS NULL OR to_status = 'approved'),
  CHECK (override = 0 OR approved_points IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_duty_reviews_duty ON duty_reviews(duty_id, created_at);
CREATE INDEX IF NOT EXISTS idx_duty_reviews_actor ON duty_reviews(actor_id);
CREATE TRIGGER IF NOT EXISTS duty_reviews_recorded BEFORE UPDATE OF id, duty_id, unit_id, actor_id, event, from_status, to_status, calculated_points, approved_points, scoring_version, override, by_owner, created_at ON duty_reviews FOR EACH ROW
BEGIN SELECT RAISE(ABORT, 'a duty review is kept as it was written'); END;
CREATE TRIGGER IF NOT EXISTS duty_reviews_reason_kept BEFORE UPDATE OF reason ON duty_reviews FOR EACH ROW WHEN NEW.reason IS NOT '[redacted under retention schedule]'
BEGIN SELECT RAISE(ABORT, 'a duty review is kept as it was written'); END;

-- Vantage support changing how somebody signs in when that account holds authority: one staff member asks, with a
-- reason, and another approves before the change is made (ADR-0013). A request is used once, by the staff member who
-- asked, for the account, the change and the EDIPI it names, and lapses a day after it is made.
CREATE TABLE IF NOT EXISTS credential_approvals (
  id             TEXT PRIMARY KEY,
  target_user_id TEXT NOT NULL REFERENCES users(id),
  action         TEXT NOT NULL CHECK (action IN ('temporary_password', 'reset_mfa', 'edipi')),
  -- The EDIPI asked for, when the change is one; NULL removes it.
  edipi          TEXT,
  reason         TEXT NOT NULL,
  requested_by   TEXT NOT NULL REFERENCES users(id),
  requested_at   TEXT NOT NULL,
  status         TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'used', 'expired', 'cancelled')),
  decided_by     TEXT REFERENCES users(id),
  decided_at     TEXT,
  decision_note  TEXT,
  used_at        TEXT,
  expires_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_credential_approvals_target ON credential_approvals(target_user_id, status);
CREATE INDEX IF NOT EXISTS idx_credential_approvals_status ON credential_approvals(status, requested_at);

-- A feature a Vantage Administrator has turned off for one Unit Instance, with the reason (ADR-0014). A row only ever
-- withholds: a feature the service has off stays off everywhere, and removing the row gives the Unit Instance the
-- service's setting again. Lead Unit Managers are told each time, and every change is in both audit trails.
CREATE TABLE IF NOT EXISTS instance_feature_flags (
  org_id  TEXT NOT NULL REFERENCES organizations(id),
  flag    TEXT NOT NULL CHECK (flag IN ('attachments', 'intake')),
  reason  TEXT NOT NULL,
  set_by  TEXT REFERENCES users(id),
  set_at  TEXT NOT NULL,
  PRIMARY KEY (org_id, flag)
);

-- A Marine's personnel record in one Unit Instance (ADR-0017): who supervises them there and the day they checked in.
-- One row per person per Unit Instance, since a Marine who serves in two answers to a supervisor in each. A supervisor is
-- a member of the same Unit Instance (the boundary triggers keep it so), is never the Marine, and confers no permission:
-- authority stays in roles. The history of each change is in personnel_events.
CREATE TABLE IF NOT EXISTS personnel_records (
  org_id        TEXT NOT NULL REFERENCES organizations(id),
  user_id       TEXT NOT NULL REFERENCES users(id),
  supervisor_id TEXT REFERENCES users(id) CHECK (supervisor_id IS NULL OR supervisor_id <> user_id),
  checked_in_on TEXT,
  updated_at    TEXT NOT NULL,
  updated_by    TEXT REFERENCES users(id),
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_personnel_records_supervisor ON personnel_records(org_id, supervisor_id);

-- Functional responsibilities a Marine holds in a Unit Instance besides their billet: "Unit Voting Officer", "Safety
-- NCO". Ended rather than deleted, so the record keeps who held what and when (ADR-0017).
CREATE TABLE IF NOT EXISTS personnel_responsibilities (
  id          TEXT PRIMARY KEY,
  org_id      TEXT NOT NULL REFERENCES organizations(id),
  user_id     TEXT NOT NULL REFERENCES users(id),
  unit_id     TEXT REFERENCES units(id),
  title       TEXT NOT NULL,
  starts_on   TEXT,
  ends_on     TEXT,
  assigned_by TEXT REFERENCES users(id),
  created_at  TEXT NOT NULL,
  ended_at    TEXT,
  ended_by    TEXT REFERENCES users(id),
  end_reason  TEXT
);
CREATE INDEX IF NOT EXISTS idx_personnel_responsibilities_person ON personnel_responsibilities(org_id, user_id, ended_at);

-- The history of a Marine's personnel facts (ADR-0017): rank, MOS, EAS and account status (org_id NULL, since they are
-- the person's wherever they serve), and supervisor, check-in and assignment dates in one Unit Instance. Database
-- triggers write each row (migration 024), so every path that changes one of them leaves its history; the service then
-- names who made the change, how (source) and why (reason), and the bulk change it was part of (batch_id).
CREATE TABLE IF NOT EXISTS personnel_events (
  id         INTEGER PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id),
  org_id     TEXT REFERENCES organizations(id),
  unit_id    TEXT REFERENCES units(id),
  field      TEXT NOT NULL,
  from_value TEXT,
  to_value   TEXT,
  source     TEXT,
  reason     TEXT,
  actor_id   TEXT REFERENCES users(id),
  batch_id   TEXT,
  at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_personnel_events_user ON personnel_events(user_id, at);
CREATE INDEX IF NOT EXISTS idx_personnel_events_org ON personnel_events(org_id, at);

-- The kinds of financial error report a Unit Instance files (ADR-0021): unliquidated obligations, open commitments,
-- unmatched transactions, invoices on hold, sync errors, and its own. Kept by its Unit Managers beside its duty types;
-- retired rather than deleted, so a report filed under one still names it.
CREATE TABLE IF NOT EXISTS error_report_types (
  id          TEXT PRIMARY KEY,
  org_id      TEXT NOT NULL REFERENCES organizations(id),
  code        TEXT NOT NULL,
  name        TEXT NOT NULL,
  description TEXT,
  active      INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by  TEXT REFERENCES users(id),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  UNIQUE (org_id, code)
);

-- One filed error report (ADR-0021, migration 029): what a report of one type said for one unit on the day it stands on
-- (as_of), read from an uploaded file. A series is a unit and a type; two of its reports compare. Filed once and never
-- changed: a report filed in error is withdrawn with a reason, kept, and left out of every comparison. The file's name
-- and hash are kept here, so the report still says where it came from after the file's bytes are released.
CREATE TABLE IF NOT EXISTS error_snapshots (
  id               TEXT PRIMARY KEY,
  org_id           TEXT NOT NULL REFERENCES organizations(id),
  unit_id          TEXT NOT NULL REFERENCES units(id),
  type_id          TEXT NOT NULL REFERENCES error_report_types(id),
  source_file_id   TEXT NOT NULL REFERENCES source_files(id),
  filename         TEXT NOT NULL,
  sha256           TEXT NOT NULL,
  as_of            TEXT NOT NULL,
  sheet_name       TEXT NOT NULL,
  header_row       INTEGER NOT NULL,
  -- JSON: the one or two columns that identify a row, and each column's role (shared/errorReports.ts COLUMN_ROLES).
  key_columns      TEXT NOT NULL,
  columns          TEXT NOT NULL,
  -- JSON: the statuses, as compared, that close a row.
  closed_statuses  TEXT NOT NULL DEFAULT '[]',
  row_count        INTEGER NOT NULL,
  open_count       INTEGER NOT NULL,
  open_cents       INTEGER NOT NULL,
  rejected_rows    INTEGER NOT NULL DEFAULT 0,
  rejections       TEXT NOT NULL DEFAULT '[]',
  note             TEXT,
  filed_by         TEXT NOT NULL REFERENCES users(id),
  filed_at         TEXT NOT NULL,
  withdrawn_at     TEXT,
  withdrawn_by     TEXT REFERENCES users(id),
  withdrawn_reason TEXT,
  CHECK (withdrawn_at IS NULL OR (withdrawn_by IS NOT NULL AND withdrawn_reason IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_error_snapshots_series ON error_snapshots(unit_id, type_id, as_of);
CREATE INDEX IF NOT EXISTS idx_error_snapshots_org ON error_snapshots(org_id, filed_at);
-- One report a day in a series, and one filing of a file, among those not withdrawn.
CREATE UNIQUE INDEX IF NOT EXISTS idx_error_snapshots_day ON error_snapshots(unit_id, type_id, as_of) WHERE withdrawn_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_error_snapshots_file ON error_snapshots(unit_id, type_id, sha256) WHERE withdrawn_at IS NULL;
CREATE TRIGGER IF NOT EXISTS error_snapshots_filed BEFORE UPDATE OF id, org_id, unit_id, type_id, source_file_id, filename, sha256, as_of, sheet_name, header_row, key_columns, columns, closed_statuses, row_count, open_count, open_cents, rejected_rows, rejections, note, filed_by, filed_at ON error_snapshots FOR EACH ROW
BEGIN SELECT RAISE(ABORT, 'a filed error report is never changed: file the corrected report, and withdraw this one'); END;
CREATE TRIGGER IF NOT EXISTS error_snapshots_withdrawn BEFORE UPDATE OF withdrawn_at, withdrawn_by, withdrawn_reason ON error_snapshots FOR EACH ROW WHEN OLD.withdrawn_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'a withdrawn error report stays withdrawn'); END;
CREATE TRIGGER IF NOT EXISTS error_snapshots_append_only_delete BEFORE DELETE ON error_snapshots
FOR EACH ROW WHEN COALESCE((SELECT value FROM meta WHERE key = 'demo_database'), '0') <> '1'
BEGIN SELECT RAISE(ABORT, 'a filed error report is never removed: withdraw it'); END;

-- The rows of a filed error report, one per identifier, as the report gave them: the fields its columns were given
-- roles for, read once when it was filed, and every column it kept (data, JSON, header to cell). Never changed or removed.
-- owner_user_id is the Marine the owner names, when it named exactly one in the unit on the day it was filed.
CREATE TABLE IF NOT EXISTS error_snapshot_rows (
  snapshot_id   TEXT NOT NULL REFERENCES error_snapshots(id),
  natural_key   TEXT NOT NULL,
  source_row    INTEGER NOT NULL,
  reference     TEXT,
  description   TEXT,
  category      TEXT,
  unit_text     TEXT,
  owner         TEXT,
  owner_user_id TEXT REFERENCES users(id),
  status        TEXT,
  closed        INTEGER NOT NULL CHECK (closed IN (0, 1)),
  amount_cents  INTEGER,
  opened_on     TEXT,
  age_days      INTEGER,
  data          TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (snapshot_id, natural_key)
);
CREATE INDEX IF NOT EXISTS idx_error_snapshot_rows_key ON error_snapshot_rows(natural_key);
CREATE INDEX IF NOT EXISTS idx_error_snapshot_rows_owner ON error_snapshot_rows(owner_user_id) WHERE owner_user_id IS NOT NULL;
CREATE TRIGGER IF NOT EXISTS error_snapshot_rows_append_only_update BEFORE UPDATE ON error_snapshot_rows
BEGIN SELECT RAISE(ABORT, 'the rows of a filed error report are never changed'); END;
CREATE TRIGGER IF NOT EXISTS error_snapshot_rows_append_only_delete BEFORE DELETE ON error_snapshot_rows
FOR EACH ROW WHEN COALESCE((SELECT value FROM meta WHERE key = 'demo_database'), '0') <> '1'
BEGIN SELECT RAISE(ABORT, 'the rows of a filed error report are never removed'); END;

-- Guidance on file for the case diagnoser (ADR-0022, migration 030): one short, cited statement about one issue type and
-- one section of a diagnosis, ranked by the kind of source it is (shared/procedureTypes.ts PROVENANCE). org_id is the Unit
-- Instance it binds; NULL is the whole service, which only official policy and official system guidance are, put on file
-- by a Vantage Administrator. A Unit Manager puts approved command SOPs and validated SME workflows on file for their
-- instance. A validated historical case names the resolved case (work_item_id), its unit and the cause decided on it.
-- Never edited or removed: a change is a new entry that retires the one it replaces (supersedes_id), and a retired entry
-- keeps its words, so any diagnosis given on any day can be rebuilt from what was on file that day.
CREATE TABLE IF NOT EXISTS case_guidance (
  id             TEXT PRIMARY KEY,
  org_id         TEXT REFERENCES organizations(id),
  authority      TEXT NOT NULL CHECK (authority IN ('official_policy', 'official_system_guidance', 'approved_local_sop', 'validated_sme_workflow', 'historical_case')),
  issue          TEXT NOT NULL CHECK (issue IN ('any', 'umt', 'umt_2way', 'invoice_hold', 'feeder_reject', 'interface_error', 'ocmt', 'udou', 'dou', 'oto')),
  section        TEXT NOT NULL CHECK (section IN ('probable_cause', 'missing_information', 'research', 'systems', 'calculations', 'corrective_action', 'approvals', 'verification', 'resolution_criteria')),
  text           TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 1000),
  -- Where a reader looks it up: the SOP and paragraph, the policy and chapter, or the case.
  citation       TEXT NOT NULL CHECK (length(citation) BETWEEN 1 AND 300),
  -- Who approved the SOP or validated the workflow, as the document names them.
  approved_by    TEXT CHECK (approved_by IS NULL OR length(approved_by) <= 200),
  effective_on   TEXT,
  work_item_id   TEXT REFERENCES work_items(id),
  unit_id        TEXT REFERENCES units(id),
  cause          TEXT,
  supersedes_id  TEXT REFERENCES case_guidance(id),
  recorded_by    TEXT NOT NULL REFERENCES users(id),
  recorded_at    TEXT NOT NULL,
  retired_at     TEXT,
  retired_by     TEXT REFERENCES users(id),
  retired_reason TEXT,
  CHECK ((authority IN ('official_policy', 'official_system_guidance')) = (org_id IS NULL)),
  CHECK ((authority = 'historical_case') = (work_item_id IS NOT NULL)),
  CHECK (authority <> 'historical_case' OR (unit_id IS NOT NULL AND cause IS NOT NULL)),
  CHECK (authority NOT IN ('approved_local_sop', 'validated_sme_workflow') OR approved_by IS NOT NULL),
  CHECK (retired_at IS NULL OR (retired_by IS NOT NULL AND retired_reason IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_case_guidance_org ON case_guidance(org_id, issue) WHERE retired_at IS NULL;
-- A case is validated as an example once at a time.
CREATE UNIQUE INDEX IF NOT EXISTS idx_case_guidance_case ON case_guidance(work_item_id) WHERE work_item_id IS NOT NULL AND retired_at IS NULL;
-- An entry is replaced once: two entries cannot both claim to be the wording that replaced it.
CREATE UNIQUE INDEX IF NOT EXISTS idx_case_guidance_supersedes ON case_guidance(supersedes_id) WHERE supersedes_id IS NOT NULL;
CREATE TRIGGER IF NOT EXISTS case_guidance_recorded BEFORE UPDATE OF id, org_id, authority, issue, section, text, citation, approved_by, effective_on, work_item_id, unit_id, cause, supersedes_id, recorded_by, recorded_at ON case_guidance FOR EACH ROW
BEGIN SELECT RAISE(ABORT, 'guidance on file is never changed: put the new wording on file, and retire this entry'); END;
CREATE TRIGGER IF NOT EXISTS case_guidance_retired BEFORE UPDATE OF retired_at, retired_by, retired_reason ON case_guidance FOR EACH ROW WHEN OLD.retired_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'a retired guidance entry stays retired'); END;
CREATE TRIGGER IF NOT EXISTS case_guidance_append_only_delete BEFORE DELETE ON case_guidance
FOR EACH ROW WHEN COALESCE((SELECT value FROM meta WHERE key = 'demo_database'), '0') <> '1'
BEGIN SELECT RAISE(ABORT, 'guidance on file is never removed: retire it'); END;

-- What a person said about one recommendation of a case's diagnosis (ADR-0073, migration 051): accepted, rejected, or
-- corrected with the wording they would have given. rec_key names the recommendation (the same recommendation on any
-- case has the same key) and rec_text is how it read then. A person's latest word on a recommendation of a case stands;
-- earlier words are kept. It is a lead for the next case of the same issue type in the Unit Instance, ranked just above
-- inference and never raised by repetition. A Unit Manager who puts a correction on file as the command's guidance
-- links it (guidance_id), and the guidance then speaks instead. Kept as given: only that link is ever set, once.
CREATE TABLE IF NOT EXISTS diagnosis_feedback (
  id             TEXT PRIMARY KEY,
  org_id         TEXT NOT NULL REFERENCES organizations(id),
  unit_id        TEXT NOT NULL REFERENCES units(id),
  work_item_id   TEXT NOT NULL REFERENCES work_items(id),
  issue          TEXT NOT NULL CHECK (issue IN ('umt', 'umt_2way', 'invoice_hold', 'feeder_reject', 'interface_error', 'ocmt', 'udou', 'dou', 'oto')),
  section        TEXT NOT NULL CHECK (section IN ('probable_cause', 'missing_information', 'research', 'systems', 'calculations', 'corrective_action', 'documents', 'approvals', 'downstream', 'verification', 'resolution_criteria')),
  rec_key        TEXT NOT NULL CHECK (length(rec_key) BETWEEN 1 AND 80),
  rec_text       TEXT NOT NULL CHECK (length(rec_text) BETWEEN 1 AND 2000),
  authority      TEXT NOT NULL CHECK (length(authority) BETWEEN 1 AND 40),
  verdict        TEXT NOT NULL CHECK (verdict IN ('accepted', 'rejected', 'corrected')),
  note           TEXT CHECK (note IS NULL OR length(note) BETWEEN 1 AND 1000),
  engine_version TEXT NOT NULL,
  recorded_by    TEXT NOT NULL REFERENCES users(id),
  recorded_at    TEXT NOT NULL,
  guidance_id    TEXT REFERENCES case_guidance(id),
  CHECK (verdict <> 'corrected' OR note IS NOT NULL),
  CHECK (verdict <> 'accepted' OR note IS NULL)
);
CREATE INDEX IF NOT EXISTS idx_diagnosis_feedback_issue ON diagnosis_feedback(org_id, issue, rec_key);
CREATE INDEX IF NOT EXISTS idx_diagnosis_feedback_case ON diagnosis_feedback(work_item_id, recorded_by);
-- One person's latest word on one recommendation of one case is one row: each is recorded later than the one before.
CREATE UNIQUE INDEX IF NOT EXISTS idx_diagnosis_feedback_latest ON diagnosis_feedback(work_item_id, rec_key, recorded_by, recorded_at);
-- Nothing given changes. The one thing set later is the guidance a Unit Manager put a correction on file as, and that once.
CREATE TRIGGER IF NOT EXISTS diagnosis_feedback_kept BEFORE UPDATE ON diagnosis_feedback FOR EACH ROW
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.unit_id IS NOT OLD.unit_id OR NEW.work_item_id IS NOT OLD.work_item_id
  OR NEW.issue IS NOT OLD.issue OR NEW.section IS NOT OLD.section OR NEW.rec_key IS NOT OLD.rec_key OR NEW.rec_text IS NOT OLD.rec_text
  OR NEW.authority IS NOT OLD.authority OR NEW.verdict IS NOT OLD.verdict OR NEW.note IS NOT OLD.note OR NEW.engine_version IS NOT OLD.engine_version
  OR NEW.recorded_by IS NOT OLD.recorded_by OR NEW.recorded_at IS NOT OLD.recorded_at
  OR (OLD.guidance_id IS NOT NULL AND NEW.guidance_id IS NOT OLD.guidance_id)
BEGIN SELECT RAISE(ABORT, 'feedback is kept as it was given, and once put on file it stays linked: give it again to change it'); END;
CREATE TRIGGER IF NOT EXISTS diagnosis_feedback_append_only_delete BEFORE DELETE ON diagnosis_feedback
FOR EACH ROW WHEN COALESCE((SELECT value FROM meta WHERE key = 'demo_database'), '0') <> '1'
BEGIN SELECT RAISE(ABORT, 'feedback is never removed'); END;

-- Approved authoritative sources of course details (ADR-0029, migration 036). A Vantage Administrator registers
-- one with the authorization that approves it for Vantage, and loads the catalog it publishes; Vantage fetches nothing
-- and keeps no course list of its own. Service-wide: a course is the same course in every Unit Instance. Never edited or
-- removed: a source is withdrawn with a reason, and from then on nothing is verified against it.
CREATE TABLE IF NOT EXISTS course_sources (
  id                 TEXT PRIMARY KEY,
  name               TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  -- Who publishes it, and the document, memo or ticket that approves it for Vantage, with who approved it and when.
  authority          TEXT NOT NULL CHECK (length(authority) BETWEEN 1 AND 200),
  approval_reference TEXT NOT NULL CHECK (length(approval_reference) BETWEEN 1 AND 300),
  approved_by        TEXT NOT NULL CHECK (length(approved_by) BETWEEN 1 AND 200),
  approved_on        TEXT NOT NULL,
  notes              TEXT CHECK (notes IS NULL OR length(notes) <= 1000),
  recorded_by        TEXT NOT NULL REFERENCES users(id),
  recorded_at        TEXT NOT NULL,
  withdrawn_at       TEXT,
  withdrawn_by       TEXT REFERENCES users(id),
  withdrawn_reason   TEXT,
  CHECK ((withdrawn_at IS NULL) = (withdrawn_by IS NULL) AND (withdrawn_at IS NULL) = (withdrawn_reason IS NULL))
);
-- Two sources in use never share a name, so a training's "verified against" names one.
CREATE UNIQUE INDEX IF NOT EXISTS idx_course_sources_name ON course_sources(lower(name)) WHERE withdrawn_at IS NULL;
CREATE TRIGGER IF NOT EXISTS course_sources_recorded BEFORE UPDATE OF id, name, authority, approval_reference, approved_by, approved_on, notes, recorded_by, recorded_at ON course_sources FOR EACH ROW
BEGIN SELECT RAISE(ABORT, 'an approved course source is never changed: withdraw it and register it again'); END;
CREATE TRIGGER IF NOT EXISTS course_sources_withdrawn BEFORE UPDATE OF withdrawn_at, withdrawn_by, withdrawn_reason ON course_sources FOR EACH ROW WHEN OLD.withdrawn_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'a withdrawn course source stays withdrawn'); END;
CREATE TRIGGER IF NOT EXISTS course_sources_append_only_delete BEFORE DELETE ON course_sources
FOR EACH ROW WHEN COALESCE((SELECT value FROM meta WHERE key = 'demo_database'), '0') <> '1'
BEGIN SELECT RAISE(ABORT, 'an approved course source is never removed: withdraw it'); END;

-- Each catalog file a Vantage Administrator loaded for a source: staged (read, scanned and counted, waiting to be applied),
-- current (what lookups answer from), superseded by a later one, or discarded. The file itself is not kept: its hash, its
-- size, the day its data is as of and what it was found to hold are (preview, shared/courses.ts CatalogPreview).
CREATE TABLE IF NOT EXISTS course_catalog_loads (
  id            TEXT PRIMARY KEY,
  source_id     TEXT NOT NULL REFERENCES course_sources(id),
  status        TEXT NOT NULL CHECK (status IN ('staged', 'current', 'superseded', 'discarded')),
  as_of         TEXT NOT NULL,
  file_name     TEXT NOT NULL CHECK (length(file_name) BETWEEN 1 AND 255),
  file_sha256   TEXT NOT NULL CHECK (length(file_sha256) = 64),
  byte_size     INTEGER NOT NULL CHECK (byte_size > 0),
  entry_count   INTEGER NOT NULL CHECK (entry_count >= 0),
  preview       TEXT NOT NULL CHECK (json_valid(preview)),
  staged_by     TEXT NOT NULL REFERENCES users(id),
  staged_at     TEXT NOT NULL,
  applied_by    TEXT REFERENCES users(id),
  applied_at    TEXT,
  superseded_at TEXT,
  discarded_at  TEXT,
  CHECK ((applied_at IS NULL) = (applied_by IS NULL)),
  CHECK ((status IN ('current', 'superseded')) = (applied_at IS NOT NULL)),
  CHECK ((status = 'superseded') = (superseded_at IS NOT NULL)),
  CHECK ((status = 'discarded') = (discarded_at IS NOT NULL))
);
-- A source answers from one catalog at a time, and waits on one staged file at a time.
CREATE UNIQUE INDEX IF NOT EXISTS idx_course_catalog_current ON course_catalog_loads(source_id) WHERE status = 'current';
CREATE UNIQUE INDEX IF NOT EXISTS idx_course_catalog_staged ON course_catalog_loads(source_id) WHERE status = 'staged';
CREATE TRIGGER IF NOT EXISTS course_catalog_loads_recorded BEFORE UPDATE OF id, source_id, as_of, file_name, file_sha256, byte_size, entry_count, preview, staged_by, staged_at ON course_catalog_loads FOR EACH ROW
BEGIN SELECT RAISE(ABORT, 'a catalog load is never changed: load the file again'); END;
CREATE TRIGGER IF NOT EXISTS course_catalog_loads_status BEFORE UPDATE OF status ON course_catalog_loads FOR EACH ROW
WHEN NOT (NEW.status = OLD.status OR (OLD.status = 'staged' AND NEW.status IN ('current', 'discarded')) OR (OLD.status = 'current' AND NEW.status = 'superseded'))
BEGIN SELECT RAISE(ABORT, 'a catalog goes from staged to current or discarded, and from current to superseded, never back'); END;
CREATE TRIGGER IF NOT EXISTS course_catalog_loads_append_only_delete BEFORE DELETE ON course_catalog_loads
FOR EACH ROW WHEN COALESCE((SELECT value FROM meta WHERE key = 'demo_database'), '0') <> '1'
BEGIN SELECT RAISE(ABORT, 'a catalog load is never removed'); END;

-- One course as a catalog load lists it: its code as the source writes it, the code as it is matched (letters and digits,
-- upper case, shared/courses.ts courseKey), and the values the source gives. Never changed. Kept while its load is or was
-- current, so a training verified against it can always say what the source said; removed only with a staged load that
-- is discarded, which nothing was ever verified against.
CREATE TABLE IF NOT EXISTS course_catalog_entries (
  id           TEXT PRIMARY KEY,
  load_id      TEXT NOT NULL REFERENCES course_catalog_loads(id),
  line         INTEGER NOT NULL CHECK (line >= 1),
  code         TEXT NOT NULL CHECK (length(code) BETWEEN 1 AND 40),
  code_key     TEXT NOT NULL CHECK (length(code_key) BETWEEN 1 AND 40),
  name         TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 300),
  provider     TEXT CHECK (provider IS NULL OR length(provider) <= 200),
  description  TEXT CHECK (description IS NULL OR length(description) <= 4000),
  hours        REAL CHECK (hours IS NULL OR (hours >= 0 AND hours <= 10000)),
  ceus         REAL CHECK (ceus IS NULL OR (ceus >= 0 AND ceus <= 1000)),
  category     TEXT CHECK (category IS NULL OR length(category) <= 100),
  requirements TEXT CHECK (requirements IS NULL OR length(requirements) <= 2000),
  ranks        TEXT CHECK (ranks IS NULL OR length(ranks) <= 500),
  mos          TEXT CHECK (mos IS NULL OR length(mos) <= 500)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_course_catalog_entries_code ON course_catalog_entries(load_id, code_key);
CREATE INDEX IF NOT EXISTS idx_course_catalog_entries_lookup ON course_catalog_entries(code_key);
CREATE TRIGGER IF NOT EXISTS course_catalog_entries_recorded BEFORE UPDATE ON course_catalog_entries FOR EACH ROW
BEGIN SELECT RAISE(ABORT, 'a catalog entry is never changed: load the catalog again'); END;
CREATE TRIGGER IF NOT EXISTS course_catalog_entries_kept BEFORE DELETE ON course_catalog_entries
FOR EACH ROW WHEN COALESCE((SELECT value FROM meta WHERE key = 'demo_database'), '0') <> '1'
  AND COALESCE((SELECT status FROM course_catalog_loads WHERE id = OLD.load_id), 'staged') <> 'staged'
BEGIN SELECT RAISE(ABORT, 'a catalog entry is kept once its catalog was applied'); END;

-- A leader's message to a unit and every team beneath it, kept as it was sent so the Marines it went to can read it in
-- Vantage (ADR-0049). The names are as they read at the send, as the email printed them. Kept 180 days unless a legal
-- hold keeps it (server/services/teamMessages.ts), then removed with its files and its list of recipients.
CREATE TABLE IF NOT EXISTS team_messages (
  id                 TEXT PRIMARY KEY,
  org_id             TEXT NOT NULL REFERENCES organizations(id),
  unit_id            TEXT NOT NULL REFERENCES units(id),
  sender_id          TEXT NOT NULL REFERENCES users(id),
  sender_name        TEXT NOT NULL CHECK (length(sender_name) BETWEEN 1 AND 200),
  unit_label         TEXT NOT NULL CHECK (length(unit_label) BETWEEN 1 AND 200),
  unit_name          TEXT NOT NULL CHECK (length(unit_name) BETWEEN 1 AND 200),
  subject            TEXT NOT NULL CHECK (length(subject) BETWEEN 1 AND 120),
  body               TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 5000),
  marking            TEXT NOT NULL CHECK (length(marking) BETWEEN 1 AND 200),
  files_confirmed_at TEXT,
  created_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_team_messages_created ON team_messages(created_at);
CREATE INDEX IF NOT EXISTS idx_team_messages_org ON team_messages(org_id, created_at);
CREATE INDEX IF NOT EXISTS idx_team_messages_sender ON team_messages(sender_id, created_at);
CREATE TRIGGER IF NOT EXISTS team_messages_kept BEFORE UPDATE ON team_messages FOR EACH ROW
BEGIN SELECT RAISE(ABORT, 'a team message is kept as it was sent'); END;

-- Who a team message went to, decided at the send, and how each was reached. Only these Marines and the sender open it,
-- and only while they belong to its Unit Instance.
CREATE TABLE IF NOT EXISTS team_message_recipients (
  message_id   TEXT NOT NULL REFERENCES team_messages(id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users(id),
  org_id       TEXT NOT NULL REFERENCES organizations(id),
  delivery     TEXT NOT NULL CHECK (delivery IN ('pending', 'emailed', 'queued', 'failed', 'refused', 'app_only')),
  -- A copy the receiving server asked to retry: its mail log row, which the retry settles. How it ended is read there.
  email_log_id TEXT CHECK (email_log_id IS NULL OR delivery = 'queued'),
  PRIMARY KEY (message_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_team_message_recipients_user ON team_message_recipients(user_id);

-- The files a team message carried, as each was attached to every email: five at most, each scanned clean before the
-- send (a message with a file that was not is never kept). Never changed.
CREATE TABLE IF NOT EXISTS team_message_files (
  id            TEXT PRIMARY KEY,
  message_id    TEXT NOT NULL REFERENCES team_messages(id) ON DELETE CASCADE,
  org_id        TEXT NOT NULL REFERENCES organizations(id),
  position      INTEGER NOT NULL CHECK (position BETWEEN 1 AND 5),
  original_name TEXT NOT NULL CHECK (length(original_name) BETWEEN 1 AND 120),
  mime_type     TEXT NOT NULL CHECK (length(mime_type) BETWEEN 1 AND 100),
  size_bytes    INTEGER NOT NULL CHECK (size_bytes > 0),
  sha256        TEXT NOT NULL CHECK (length(sha256) = 64),
  scan_status   TEXT NOT NULL CHECK (scan_status = 'clean'),
  scanner       TEXT NOT NULL CHECK (length(scanner) BETWEEN 1 AND 40),
  content       BLOB NOT NULL,
  created_at    TEXT NOT NULL,
  UNIQUE (message_id, position)
);
CREATE TRIGGER IF NOT EXISTS team_message_files_kept BEFORE UPDATE ON team_message_files FOR EACH ROW
BEGIN SELECT RAISE(ABORT, 'a file sent with a team message is kept as it was sent'); END;

-- What a setting held before and after each change made from either console, who made it, when, and who approved it
-- when a second Vantage Administrator had to (ADR-0053). Written beside the audit entry, never instead of it, with each
-- value whole as JSON. A Unit Instance's rows go with it; a row is never changed.
CREATE TABLE IF NOT EXISTS setting_changes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  scope        TEXT NOT NULL CHECK (scope IN ('platform', 'org')),
  org_id       TEXT REFERENCES organizations(id) ON DELETE CASCADE,
  setting      TEXT NOT NULL CHECK (length(setting) BETWEEN 1 AND 80),
  -- The announcement or scheduled maintenance a change is about; NULL for a setting.
  item_id      TEXT CHECK (item_id IS NULL OR length(item_id) BETWEEN 1 AND 64),
  before_value TEXT NOT NULL CHECK (length(before_value) <= 20000 AND json_valid(before_value)),
  after_value  TEXT NOT NULL CHECK (length(after_value) <= 20000 AND json_valid(after_value)),
  -- NULL when the service made the change itself (a scheduled start) or carried it over from an older build.
  actor_id     TEXT REFERENCES users(id),
  -- The request a second Vantage Administrator approved, for a security-relevant limit (limit_approvals).
  approval_id  TEXT CHECK (approval_id IS NULL OR length(approval_id) BETWEEN 1 AND 64),
  approved_by  TEXT REFERENCES users(id),
  at           TEXT NOT NULL,
  CHECK ((scope = 'platform') = (org_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_setting_changes_setting ON setting_changes(scope, org_id, setting, id);
CREATE INDEX IF NOT EXISTS idx_setting_changes_item ON setting_changes(item_id) WHERE item_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_setting_changes_actor ON setting_changes(actor_id);
CREATE TRIGGER IF NOT EXISTS setting_changes_kept BEFORE UPDATE ON setting_changes FOR EACH ROW
BEGIN SELECT RAISE(ABORT, 'a setting change is kept as it was made'); END;

-- A change to a setting drafted in either console and not yet in force (ADR-0075): one per setting for each Unit
-- Instance and one per setting for the service, with the value the setting held when it was drafted, so publishing
-- refuses a draft the setting has moved past. Publishing puts the drafts in force through the same checks as a typed
-- value, writes each one's history, and removes them; discarding removes them. Nothing here is in force.
CREATE TABLE IF NOT EXISTS setting_drafts (
  id          INTEGER PRIMARY KEY,
  scope       TEXT NOT NULL CHECK (scope IN ('platform', 'org')),
  org_id      TEXT REFERENCES organizations(id) ON DELETE CASCADE,
  setting     TEXT NOT NULL CHECK (length(setting) BETWEEN 1 AND 80),
  -- JSON, as server/services/settingDrafts.ts writes it.
  value       TEXT NOT NULL CHECK (length(value) <= 20000),
  base_value  TEXT NOT NULL CHECK (length(base_value) <= 20000),
  drafted_by  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  drafted_at  TEXT NOT NULL,
  CHECK ((scope = 'platform') = (org_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_setting_drafts_org ON setting_drafts(org_id, setting) WHERE scope = 'org';
CREATE UNIQUE INDEX IF NOT EXISTS idx_setting_drafts_platform ON setting_drafts(setting) WHERE scope = 'platform';
CREATE INDEX IF NOT EXISTS idx_setting_drafts_by ON setting_drafts(drafted_by);

-- A request to change a security-relevant operational limit (ADR-0053), answered as ADR-0013 has a change to how somebody
-- signs in answered: one Vantage Administrator asks with a reason, another approves or denies, and the one who asked
-- saves exactly the value approved, once, within a day of asking.
CREATE TABLE IF NOT EXISTS limit_approvals (
  id            TEXT PRIMARY KEY,
  setting       TEXT NOT NULL CHECK (length(setting) BETWEEN 1 AND 80),
  -- The value asked for; NULL gives the limit the deployment's value back.
  value         INTEGER CHECK (value IS NULL OR value >= 0),
  reason        TEXT NOT NULL CHECK (length(reason) BETWEEN 10 AND 300),
  requested_by  TEXT NOT NULL REFERENCES users(id),
  requested_at  TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'used', 'expired', 'cancelled')),
  decided_by    TEXT REFERENCES users(id),
  decided_at    TEXT,
  decision_note TEXT CHECK (decision_note IS NULL OR length(decision_note) <= 300),
  used_at       TEXT,
  expires_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_limit_approvals_status ON limit_approvals(status, requested_at);
CREATE INDEX IF NOT EXISTS idx_limit_approvals_requester ON limit_approvals(requested_by);

-- A message shown from its start to its end (ADR-0053): across the service when org_id is NULL, or to one Unit
-- Instance's members and its console. Edited or withdrawn early, never deleted, so its history still reads.
CREATE TABLE IF NOT EXISTS announcements (
  id           TEXT PRIMARY KEY,
  org_id       TEXT REFERENCES organizations(id) ON DELETE CASCADE,
  message      TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 300),
  starts_at    TEXT NOT NULL,
  -- NULL shows it until somebody withdraws it.
  ends_at      TEXT CHECK (ends_at IS NULL OR ends_at > starts_at),
  created_by   TEXT REFERENCES users(id),
  created_at   TEXT NOT NULL,
  updated_by   TEXT REFERENCES users(id),
  updated_at   TEXT,
  withdrawn_by TEXT REFERENCES users(id),
  withdrawn_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_announcements_org ON announcements(org_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_announcements_created_by ON announcements(created_by);

-- What a Unit Instance says to its members on Today, until a Unit Manager changes it. Plain text; none is no row. Each
-- change is in the Unit Instance's setting history (setting welcomeMessage), so a cleared one is still there.
CREATE TABLE IF NOT EXISTS welcome_messages (
  org_id     TEXT PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  message    TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 800),
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_welcome_messages_updated_by ON welcome_messages(updated_by);

-- An uploaded mark (ADR-0078): the service's, or one Unit Instance's. A PNG, checked for type, size and shape before it
-- is kept; served only as an image. A new one takes its place; each change is in the setting history as its version.
CREATE TABLE IF NOT EXISTS brand_marks (
  id         INTEGER PRIMARY KEY,
  scope      TEXT NOT NULL CHECK (scope IN ('platform', 'org')),
  org_id     TEXT REFERENCES organizations(id) ON DELETE CASCADE,
  image      BLOB NOT NULL CHECK (length(image) BETWEEN 1 AND 262144),
  width      INTEGER NOT NULL CHECK (width BETWEEN 32 AND 1024),
  height     INTEGER NOT NULL CHECK (height BETWEEN 32 AND 1024),
  sha256     TEXT NOT NULL CHECK (length(sha256) = 64),
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT NOT NULL,
  CHECK ((scope = 'platform' AND org_id IS NULL) OR (scope = 'org' AND org_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_brand_marks_platform ON brand_marks(scope) WHERE scope = 'platform';
CREATE UNIQUE INDEX IF NOT EXISTS idx_brand_marks_org ON brand_marks(org_id) WHERE scope = 'org';
CREATE INDEX IF NOT EXISTS idx_brand_marks_updated_by ON brand_marks(updated_by);

-- Maintenance planned ahead (ADR-0053): everyone is told before it, at its start the service closes as a Vantage
-- Administrator would close it (ADR-0011), in the trail as the service acting for whoever scheduled it, and at its planned
-- end it opens again on its own. Its reason is for staff and the trail; its message is what everyone else reads.
CREATE TABLE IF NOT EXISTS scheduled_maintenance (
  id             TEXT PRIMARY KEY,
  reason         TEXT NOT NULL CHECK (length(reason) BETWEEN 10 AND 300),
  message        TEXT CHECK (message IS NULL OR length(message) BETWEEN 1 AND 240),
  starts_at      TEXT NOT NULL,
  ends_at        TEXT NOT NULL CHECK (ends_at > starts_at),
  status         TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'started', 'cancelled', 'missed')),
  created_by     TEXT NOT NULL REFERENCES users(id),
  created_at     TEXT NOT NULL,
  updated_by     TEXT REFERENCES users(id),
  updated_at     TEXT,
  cancelled_by   TEXT REFERENCES users(id),
  cancelled_at   TEXT,
  started_at     TEXT,
  -- When the schedule opened the service again at the planned end; null if a person ended it first.
  reopened_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_scheduled_maintenance_status ON scheduled_maintenance(status, starts_at);
CREATE INDEX IF NOT EXISTS idx_scheduled_maintenance_created_by ON scheduled_maintenance(created_by);

-- Each run of a scheduled job (ADR-0054), on its schedule or started by hand from the Vantage Administrator console:
-- when, how long, whether it worked, the line it reports and the error it stopped with. Each server process writes the
-- runs it made. A job keeps its newest 50 runs, and its failures and the runs started by hand from the last 30 days, 200
-- at most. Kept with the host: a service archive leaves them out, and importing one starts the history again.
CREATE TABLE IF NOT EXISTS job_runs (
  id          TEXT PRIMARY KEY,
  job         TEXT NOT NULL CHECK (length(job) BETWEEN 1 AND 64),
  by_hand     INTEGER NOT NULL CHECK (by_hand IN (0, 1)),
  actor_id    TEXT REFERENCES users(id),
  started_at  TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  ms          INTEGER NOT NULL CHECK (ms >= 0),
  ok          INTEGER NOT NULL CHECK (ok IN (0, 1)),
  summary     TEXT CHECK (summary IS NULL OR length(summary) <= 300),
  error       TEXT CHECK (error IS NULL OR length(error) <= 300),
  CHECK (by_hand = 1 OR actor_id IS NULL)
);
CREATE INDEX IF NOT EXISTS idx_job_runs_job ON job_runs(job, started_at);
CREATE INDEX IF NOT EXISTS idx_job_runs_actor ON job_runs(actor_id) WHERE actor_id IS NOT NULL;

-- Each Unit Instance's counts day by day, the day as the deployment's time zone has it (ADR-0054), for its trend graphs.
-- From its audit trail, exact for any day: the members who signed in that day and the entries its trail gained. As its
-- tile counted them when the day was last counted, and null for a day before the counting began: its members and what
-- its files take. Counts only, never what an entry says. Kept two years.
CREATE TABLE IF NOT EXISTS instance_daily_counts (
  org_id        TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  day           TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  signed_in     INTEGER NOT NULL CHECK (signed_in >= 0),
  audit_entries INTEGER NOT NULL CHECK (audit_entries >= 0),
  members       INTEGER CHECK (members IS NULL OR members >= 0),
  files         INTEGER CHECK (files IS NULL OR files >= 0),
  bytes         INTEGER CHECK (bytes IS NULL OR bytes >= 0),
  counted_at    TEXT NOT NULL,
  PRIMARY KEY (org_id, day)
);

-- The service's counts day by day, as for each Unit Instance: from the whole audit trail the people who signed in and
-- the entries written, and as counted that day the active accounts, the Unit Instances and the database's size.
CREATE TABLE IF NOT EXISTS service_daily_counts (
  day            TEXT PRIMARY KEY CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  signed_in      INTEGER NOT NULL CHECK (signed_in >= 0),
  audit_entries  INTEGER NOT NULL CHECK (audit_entries >= 0),
  accounts       INTEGER CHECK (accounts IS NULL OR accounts >= 0),
  instances      INTEGER CHECK (instances IS NULL OR instances >= 0),
  database_bytes INTEGER CHECK (database_bytes IS NULL OR database_bytes >= 0),
  counted_at     TEXT NOT NULL
);
