import { type Db, columnsOf, orgOf } from './common.ts';

/** Two units across the boundary: both organizations known, and different. `<>` is not true when either is NULL. */
const across = (a: string, b: string) => `${orgOf(a)} <> ${orgOf(b)}`;
const projectUnit = (id: string) => `(SELECT unit_id FROM projects WHERE id = ${id})`;
const contactUnit = (id: string) => `(SELECT unit_id FROM contacts WHERE id = ${id})`;
const threadUnit = (id: string) => `(SELECT unit_id FROM threads WHERE id = ${id})`;
const itemUnit = (id: string) => `(SELECT unit_id FROM work_items WHERE id = ${id})`;
const PROJECT_CHILDREN = ['activities', 'tasks', 'work_items'] as const;
/** The tables that file rows under a project in this database. One built by hand at an older version may lack the column. */
const filedUnderProjects = (db: Db) => PROJECT_CHILDREN.filter((t) => columnsOf(db, t).has('project_id'));

/**
 * The Unit Instance boundary, kept by the database as well as by the code that enforces it (ADR-0008). Authorization
 * is decided in the server; these triggers are the second line, so that a defect or a hand-written statement cannot
 * quietly move a unit between organizations or link one instance's rows to another's. PostgreSQL row-level security
 * is the equivalent for a PostgreSQL deployment; on SQLite, which has no RLS, triggers are what the engine offers.
 *
 * They refuse only a pairing that is really across the boundary: two units whose organizations are both known and
 * differ. A row with no unit belongs to no instance, a unit an archive has not yet given its organization is not known
 * to differ, and a reference to a row that is not there yet passes, because an archive is restored table by table and
 * `instanceBoundaryViolations` checks it whole once it is in. Both ends of each reference are kept: the row that points,
 * and the row pointed at, which cannot move out from under it. An update is checked only when it changes the reference
 * or a unit, so a row joined across before this migration can still be edited. Each refusal begins `cross_instance:`,
 * which the API answers as a refusal rather than a server error.
 */
export function instanceBoundaryTriggers(db: Db) {
  const refuse = (why: string) => `BEGIN SELECT RAISE(ABORT, 'cross_instance: ${why}'); END`;
  // A unit's organization is set once, when it is created. Nothing moves it afterwards.
  db.exec(`CREATE TRIGGER IF NOT EXISTS units_org_immutable BEFORE UPDATE OF org_id ON units FOR EACH ROW
    WHEN OLD.org_id IS NOT NULL AND NEW.org_id IS NOT OLD.org_id
    ${refuse('a unit cannot change Unit Instance')}`);

  // An entry, a task or a queue item filed under a project stays inside the project's instance...
  const children = filedUnderProjects(db);
  for (const table of children) {
    const crossing = `NEW.project_id IS NOT NULL AND ${across('NEW.unit_id', projectUnit('NEW.project_id'))}`;
    db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_project_same_org_insert BEFORE INSERT ON ${table} FOR EACH ROW
      WHEN ${crossing}
      ${refuse('a project in another Unit Instance cannot be linked here')}`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_project_same_org_update BEFORE UPDATE OF project_id, unit_id ON ${table} FOR EACH ROW
      WHEN (NEW.project_id IS NOT OLD.project_id OR NEW.unit_id IS NOT OLD.unit_id) AND ${crossing}
      ${refuse('a project in another Unit Instance cannot be linked here')}`);
  }
  // ...and a project moves only where everything filed under it can follow.
  if (children.length) db.exec(`CREATE TRIGGER IF NOT EXISTS projects_children_same_org BEFORE UPDATE OF unit_id ON projects FOR EACH ROW
    WHEN NEW.unit_id IS NOT OLD.unit_id AND (${children.map((t) => `EXISTS (SELECT 1 FROM ${t} c WHERE c.project_id = NEW.id AND ${across('c.unit_id', 'NEW.unit_id')})`).join(' OR ')})
    ${refuse('work in another Unit Instance is filed under this project')}`);

  // Correspondence names a contact from its own instance, and the contact stays where its threads are.
  const contactCrossing = `NEW.contact_id IS NOT NULL AND ${across('NEW.unit_id', contactUnit('NEW.contact_id'))}`;
  db.exec(`CREATE TRIGGER IF NOT EXISTS threads_contact_same_org_insert BEFORE INSERT ON threads FOR EACH ROW
    WHEN ${contactCrossing}
    ${refuse('a contact in another Unit Instance cannot be used here')}`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS threads_contact_same_org_update BEFORE UPDATE OF contact_id, unit_id ON threads FOR EACH ROW
    WHEN (NEW.contact_id IS NOT OLD.contact_id OR NEW.unit_id IS NOT OLD.unit_id) AND ${contactCrossing}
    ${refuse('a contact in another Unit Instance cannot be used here')}`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS contacts_threads_same_org BEFORE UPDATE OF unit_id ON contacts FOR EACH ROW
    WHEN NEW.unit_id IS NOT OLD.unit_id AND EXISTS (SELECT 1 FROM threads t WHERE t.contact_id = NEW.id AND ${across('t.unit_id', 'NEW.unit_id')})
    ${refuse('correspondence in another Unit Instance names this contact')}`);

  // A thread points at work in its own instance, and neither end of the link moves out from under the other.
  const linkCrossing = across(threadUnit('NEW.thread_id'), itemUnit('NEW.work_item_id'));
  db.exec(`CREATE TRIGGER IF NOT EXISTS thread_links_same_org BEFORE INSERT ON thread_links FOR EACH ROW
    WHEN ${linkCrossing}
    ${refuse('correspondence and work in different Unit Instances cannot be linked')}`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS thread_links_same_org_update BEFORE UPDATE OF thread_id, work_item_id ON thread_links FOR EACH ROW
    WHEN ${linkCrossing}
    ${refuse('correspondence and work in different Unit Instances cannot be linked')}`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS threads_links_same_org BEFORE UPDATE OF unit_id ON threads FOR EACH ROW
    WHEN NEW.unit_id IS NOT OLD.unit_id AND EXISTS (SELECT 1 FROM thread_links l WHERE l.thread_id = NEW.id AND ${across(itemUnit('l.work_item_id'), 'NEW.unit_id')})
    ${refuse('this correspondence is linked to work in another Unit Instance')}`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS work_items_links_same_org BEFORE UPDATE OF unit_id ON work_items FOR EACH ROW
    WHEN NEW.unit_id IS NOT OLD.unit_id AND EXISTS (SELECT 1 FROM thread_links l WHERE l.work_item_id = NEW.id AND ${across(threadUnit('l.thread_id'), 'NEW.unit_id')})
    ${refuse('this work is linked to correspondence in another Unit Instance')}`);

  // A Unit Instance's configuration, and a responsibility held in it, names only its own units (ADR-0012, ADR-0017).
  for (const table of orgUnitTables(db)) {
    const crossing = `NEW.unit_id IS NOT NULL AND ${orgOf('NEW.unit_id')} <> NEW.org_id`;
    db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_unit_same_org_insert BEFORE INSERT ON ${table} FOR EACH ROW
      WHEN ${crossing}
      ${refuse('a unit in another Unit Instance cannot be named here')}`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_unit_same_org_update BEFORE UPDATE OF unit_id, org_id ON ${table} FOR EACH ROW
      WHEN (NEW.unit_id IS NOT OLD.unit_id OR NEW.org_id IS NOT OLD.org_id) AND ${crossing}
      ${refuse('a unit in another Unit Instance cannot be named here')}`);
  }

  // A membership fills a billet of its own unit's Unit Instance, and a billet stays where its holders are (ADR-0017).
  if (columnsOf(db, 'unit_members').has('billet_id')) {
    const crossing = `NEW.billet_id IS NOT NULL AND ${billetOrg('NEW.billet_id')} <> ${orgOf('NEW.unit_id')}`;
    db.exec(`CREATE TRIGGER IF NOT EXISTS unit_members_billet_same_org_insert BEFORE INSERT ON unit_members FOR EACH ROW
      WHEN ${crossing}
      ${refuse('a billet of another Unit Instance cannot be filled here')}`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS unit_members_billet_same_org_update BEFORE UPDATE OF billet_id, unit_id ON unit_members FOR EACH ROW
      WHEN (NEW.billet_id IS NOT OLD.billet_id OR NEW.unit_id IS NOT OLD.unit_id) AND ${crossing}
      ${refuse('a billet of another Unit Instance cannot be filled here')}`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS unit_billets_holders_same_org BEFORE UPDATE OF org_id ON unit_billets FOR EACH ROW
      WHEN NEW.org_id IS NOT OLD.org_id AND EXISTS (SELECT 1 FROM unit_members m WHERE m.billet_id = NEW.id AND ${orgOf('m.unit_id')} <> NEW.org_id)
      ${refuse('this billet is filled in another Unit Instance')}`);
  }
  // A filed error report, its type and the file it was read from are all one Unit Instance's (ADR-0021). A filed report
  // never changes (schema.sql), and a type or file it names never moves out from under it.
  if (columnsOf(db, 'error_snapshots').has('type_id')) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS error_snapshots_same_org BEFORE INSERT ON error_snapshots FOR EACH ROW
      WHEN ${orgOf('NEW.unit_id')} <> NEW.org_id OR ${typeOrg('NEW.type_id')} <> NEW.org_id
        OR ${orgOf(`(SELECT unit_id FROM source_files WHERE id = NEW.source_file_id)`)} <> NEW.org_id
      ${refuse('an error report, its type and its file belong to one Unit Instance')}`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS error_report_types_snapshots_same_org BEFORE UPDATE OF org_id ON error_report_types FOR EACH ROW
      WHEN NEW.org_id IS NOT OLD.org_id AND EXISTS (SELECT 1 FROM error_snapshots s WHERE s.type_id = NEW.id)
      ${refuse('error reports are filed under this type')}`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS source_files_snapshots_same_org BEFORE UPDATE OF unit_id ON source_files FOR EACH ROW
      WHEN NEW.unit_id IS NOT OLD.unit_id AND EXISTS (SELECT 1 FROM error_snapshots s WHERE s.source_file_id = NEW.id AND ${orgOf('NEW.unit_id')} <> s.org_id)
      ${refuse('an error report in another Unit Instance was read from this file')}`);
  }
  // A validated past case and the guidance entry that cites it are one Unit Instance's (ADR-0022), and so is an entry and
  // the one it replaces. Entries never change (schema.sql); a case an entry cites never moves out from under it.
  if (columnsOf(db, 'case_guidance').has('work_item_id')) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS case_guidance_same_org BEFORE INSERT ON case_guidance FOR EACH ROW
      WHEN (NEW.work_item_id IS NOT NULL AND (${orgOf(caseUnit('NEW.work_item_id'))} IS NOT NEW.org_id OR ${caseUnit('NEW.work_item_id')} IS NOT NEW.unit_id))
        OR (NEW.supersedes_id IS NOT NULL AND (SELECT org_id FROM case_guidance WHERE id = NEW.supersedes_id) IS NOT NEW.org_id)
      ${refuse('guidance and the case it cites belong to one Unit Instance')}`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS work_items_guidance_same_org BEFORE UPDATE OF unit_id ON work_items FOR EACH ROW
      WHEN NEW.unit_id IS NOT OLD.unit_id AND EXISTS (SELECT 1 FROM case_guidance g WHERE g.work_item_id = NEW.id)
      ${refuse('this case is cited as a validated example')}`);
  }
  // Feedback on a diagnosis is the Unit Instance's of the case it was given on (ADR-0073), and so is the guidance a Unit
  // Manager puts on file from it. A case feedback was given on never leaves its Unit Instance.
  if (columnsOf(db, 'diagnosis_feedback').has('work_item_id')) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS diagnosis_feedback_same_org BEFORE INSERT ON diagnosis_feedback FOR EACH ROW
      WHEN ${orgOf(caseUnit('NEW.work_item_id'))} IS NOT NEW.org_id OR ${orgOf('NEW.unit_id')} IS NOT NEW.org_id
        OR (NEW.guidance_id IS NOT NULL AND (SELECT org_id FROM case_guidance WHERE id = NEW.guidance_id) IS NOT NEW.org_id)
      ${refuse('feedback and the case it was given on belong to one Unit Instance')}`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS diagnosis_feedback_link_same_org BEFORE UPDATE OF guidance_id ON diagnosis_feedback FOR EACH ROW
      WHEN NEW.guidance_id IS NOT NULL AND (SELECT org_id FROM case_guidance WHERE id = NEW.guidance_id) IS NOT NEW.org_id
      ${refuse('feedback is put on file as its own Unit Instance’s guidance')}`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS work_items_feedback_same_org BEFORE UPDATE OF unit_id ON work_items FOR EACH ROW
      WHEN ${orgOf('NEW.unit_id')} IS NOT ${orgOf('OLD.unit_id')} AND EXISTS (SELECT 1 FROM diagnosis_feedback f WHERE f.work_item_id = NEW.id)
      ${refuse('feedback was given on this case in its Unit Instance')}`);
  }
  // A duty is stood in a unit of the Unit Instance whose duty type it is and whose scoring version scored it (ADR-0023),
  // and a duty type never moves out from under the duty recorded against it. A version's instance never changes
  // (duty_scoring_policies_published).
  if (columnsOf(db, 'duties').has('duty_type_id')) {
    const crossing = `${orgOf('NEW.unit_id')} <> ${dutyTypeOrg('NEW.duty_type_id')} OR (NEW.scoring_policy_id IS NOT NULL AND ${orgOf('NEW.unit_id')} <> ${scoringOrg('NEW.scoring_policy_id')})`;
    db.exec(`CREATE TRIGGER IF NOT EXISTS duties_same_org_insert BEFORE INSERT ON duties FOR EACH ROW
      WHEN ${crossing}
      ${refuse('a duty, its unit, its duty type and its scoring version belong to one Unit Instance')}`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS duties_same_org_update BEFORE UPDATE OF unit_id, duty_type_id, scoring_policy_id ON duties FOR EACH ROW
      WHEN (NEW.unit_id IS NOT OLD.unit_id OR NEW.duty_type_id IS NOT OLD.duty_type_id OR NEW.scoring_policy_id IS NOT OLD.scoring_policy_id) AND (${crossing})
      ${refuse('a duty, its unit, its duty type and its scoring version belong to one Unit Instance')}`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS duty_types_duties_same_org BEFORE UPDATE OF org_id ON duty_types FOR EACH ROW
      WHEN NEW.org_id IS NOT OLD.org_id AND EXISTS (SELECT 1 FROM duties d WHERE d.duty_type_id = NEW.id AND ${orgOf('d.unit_id')} <> NEW.org_id)
      ${refuse('duty in another Unit Instance is recorded against this duty type')}`);
  }
  // A duty's review history stays in its duty's Unit Instance (ADR-0024): a review is written in the unit its duty
  // stands in, and a duty that has been reviewed does not leave the Unit Instance that reviewed it.
  if (columnsOf(db, 'duty_reviews').has('duty_id')) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS duty_reviews_same_org_insert BEFORE INSERT ON duty_reviews FOR EACH ROW
      WHEN ${orgOf('NEW.unit_id')} IS NOT ${orgOf('(SELECT unit_id FROM duties WHERE id = NEW.duty_id)')}
      ${refuse('a duty review belongs to the Unit Instance of its duty')}`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS duties_reviews_same_org BEFORE UPDATE OF unit_id ON duties FOR EACH ROW
      WHEN NEW.unit_id IS NOT OLD.unit_id AND ${orgOf('NEW.unit_id')} IS NOT ${orgOf('OLD.unit_id')} AND EXISTS (SELECT 1 FROM duty_reviews r WHERE r.duty_id = NEW.id)
      ${refuse('this duty has been reviewed in its Unit Instance')}`);
  }
  // A counseling's amendment history stays in its counseling's Unit Instance (ADR-0027): an amendment is written in the
  // unit its counseling stands in, and a counseling that has been amended does not leave the Unit Instance it was amended in.
  if (columnsOf(db, 'counseling_revisions').has('counseling_id')) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS counseling_revisions_same_org_insert BEFORE INSERT ON counseling_revisions FOR EACH ROW
      WHEN ${orgOf('NEW.unit_id')} IS NOT ${orgOf('(SELECT unit_id FROM counselings WHERE id = NEW.counseling_id)')}
      ${refuse('a counseling amendment belongs to the Unit Instance of its counseling')}`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS counselings_revisions_same_org BEFORE UPDATE OF unit_id ON counselings FOR EACH ROW
      WHEN NEW.unit_id IS NOT OLD.unit_id AND ${orgOf('NEW.unit_id')} IS NOT ${orgOf('OLD.unit_id')} AND EXISTS (SELECT 1 FROM counseling_revisions r WHERE r.counseling_id = NEW.id)
      ${refuse('this counseling has been amended in its Unit Instance')}`);
  }
  // What is said on a record or a work case is said in its Unit Instance (ADR-0031): a comment, a request or an answer is
  // written in the unit of the record it hangs on. Only a new one is checked: a Marine's own comments go with their own
  // record when it moves (ADR-0008), and what others said keeps a record where it was said (assertCarriesNothingAcross).
  if (columnsOf(db, 'comments').has('reply_to')) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS comments_same_org_insert BEFORE INSERT ON comments FOR EACH ROW
      WHEN NEW.unit_id IS NOT NULL AND ${across('NEW.unit_id', commentHostUnit(db, 'NEW'))}
      ${refuse('what is said on a record is said in its Unit Instance')}`);
  }
  // A supervisor serves in the Unit Instance they supervise in. Leaving it clears them as anyone's supervisor there first
  // (server/services/personnelRecords.ts), so only a new pairing is checked.
  if (columnsOf(db, 'personnel_records').has('supervisor_id')) {
    const outside = `NEW.supervisor_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM unit_members sm JOIN units su ON su.id = sm.unit_id WHERE sm.user_id = NEW.supervisor_id AND su.org_id = NEW.org_id)`;
    db.exec(`CREATE TRIGGER IF NOT EXISTS personnel_records_supervisor_same_org_insert BEFORE INSERT ON personnel_records FOR EACH ROW
      WHEN ${outside}
      ${refuse('a supervisor must serve in the same Unit Instance')}`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS personnel_records_supervisor_same_org_update BEFORE UPDATE OF supervisor_id, org_id ON personnel_records FOR EACH ROW
      WHEN (NEW.supervisor_id IS NOT OLD.supervisor_id OR NEW.org_id IS NOT OLD.org_id) AND ${outside}
      ${refuse('a supervisor must serve in the same Unit Instance')}`);
  }
}

/**
 * The tables that belong to a Unit Instance (org_id) and may name one of its units: its configuration (ADR-0012) and the
 * responsibilities held in it (ADR-0017), where this database has them.
 */
const orgUnitTables = (db: Db) => (['unit_billets', 'training_requirements', 'personnel_responsibilities'] as const).filter((t) => columnsOf(db, t).has('unit_id') && columnsOf(db, t).has('org_id'));
const billetOrg = (id: string) => `(SELECT org_id FROM unit_billets WHERE id = ${id})`;
const typeOrg = (id: string) => `(SELECT org_id FROM error_report_types WHERE id = ${id})`;
const caseUnit = (id: string) => `(SELECT unit_id FROM work_items WHERE id = ${id})`;
const dutyTypeOrg = (id: string) => `(SELECT org_id FROM duty_types WHERE id = ${id})`;
/** The tables a comment may hang on in this database, by what it names them. */
const COMMENT_HOSTS = ['activities', 'awards', 'trainings', 'counselings', 'tasks', 'projects', 'goals', 'duties', 'work_items'] as const;
/** The unit of the record a comments row (aliased `row`) hangs on, as SQL. */
const commentHostUnit = (db: Db, row: string) => `(CASE ${row}.record_table ${COMMENT_HOSTS.filter((t) => columnsOf(db, t).has('unit_id'))
  .map((t) => `WHEN '${t}' THEN (SELECT unit_id FROM ${t} WHERE id = ${row}.record_id)`).join(' ')} END)`;
/** The Marine (or owner) of the record a comments row (aliased `row`) hangs on, as SQL. */
const commentHostOwner = (db: Db, row: string) => `(CASE ${row}.record_table ${COMMENT_HOSTS.filter((t) => columnsOf(db, t).has(t === 'work_items' ? 'owner_id' : 'user_id'))
  .map((t) => `WHEN '${t}' THEN (SELECT ${t === 'work_items' ? 'owner_id' : 'user_id'} FROM ${t} WHERE id = ${row}.record_id)`).join(' ')} END)`;
const scoringOrg = (id: string) => `(SELECT org_id FROM duty_scoring_policies WHERE id = ${id})`;

/**
 * Rows already joined across the boundary, by kind, leaving out the kinds with none. Migration 016 records what it found
 * on the way in, and an instance archive that brings any is refused, so neither is a silent pass (ADR-0008).
 */
export function instanceBoundaryViolations(db: Db): Record<string, number> {
  const checks: Record<string, string> = {
    ...Object.fromEntries(filedUnderProjects(db).map((t) => [`${t}_project`, `SELECT COUNT(*) AS n FROM ${t} x JOIN projects p ON p.id = x.project_id WHERE ${across('x.unit_id', 'p.unit_id')}`])),
    threads_contact: `SELECT COUNT(*) AS n FROM threads t JOIN contacts c ON c.id = t.contact_id WHERE ${across('t.unit_id', 'c.unit_id')}`,
    thread_links: `SELECT COUNT(*) AS n FROM thread_links l JOIN threads t ON t.id = l.thread_id JOIN work_items w ON w.id = l.work_item_id WHERE ${across('t.unit_id', 'w.unit_id')}`,
    ...Object.fromEntries(orgUnitTables(db).map((t) => [`${t}_unit`, `SELECT COUNT(*) AS n FROM ${t} x WHERE x.unit_id IS NOT NULL AND ${orgOf('x.unit_id')} <> x.org_id`])),
    ...(columnsOf(db, 'unit_members').has('billet_id') ? { unit_members_billet: `SELECT COUNT(*) AS n FROM unit_members m JOIN unit_billets b ON b.id = m.billet_id WHERE b.org_id <> ${orgOf('m.unit_id')}` } : {}),
    ...(columnsOf(db, 'error_snapshots').has('type_id') ? {
      error_snapshots: `SELECT COUNT(*) AS n FROM error_snapshots s LEFT JOIN source_files f ON f.id = s.source_file_id
        WHERE ${orgOf('s.unit_id')} <> s.org_id OR ${typeOrg('s.type_id')} <> s.org_id OR ${orgOf('f.unit_id')} <> s.org_id`,
    } : {}),
    ...(columnsOf(db, 'case_guidance').has('work_item_id') ? {
      case_guidance: `SELECT COUNT(*) AS n FROM case_guidance g LEFT JOIN work_items w ON w.id = g.work_item_id LEFT JOIN case_guidance p ON p.id = g.supersedes_id
        WHERE (g.work_item_id IS NOT NULL AND (${orgOf('w.unit_id')} IS NOT g.org_id OR w.unit_id IS NOT g.unit_id))
          OR (g.supersedes_id IS NOT NULL AND p.org_id IS NOT g.org_id)`,
    } : {}),
    ...(columnsOf(db, 'diagnosis_feedback').has('work_item_id') ? {
      diagnosis_feedback: `SELECT COUNT(*) AS n FROM diagnosis_feedback f LEFT JOIN work_items w ON w.id = f.work_item_id LEFT JOIN case_guidance g ON g.id = f.guidance_id
        WHERE ${orgOf('w.unit_id')} IS NOT f.org_id OR ${orgOf('f.unit_id')} IS NOT f.org_id OR (f.guidance_id IS NOT NULL AND g.org_id IS NOT f.org_id)`,
    } : {}),
    ...(columnsOf(db, 'duties').has('duty_type_id') ? {
      duties: `SELECT COUNT(*) AS n FROM duties d LEFT JOIN duty_types t ON t.id = d.duty_type_id LEFT JOIN duty_scoring_policies p ON p.id = d.scoring_policy_id
        WHERE ${orgOf('d.unit_id')} <> t.org_id OR ${orgOf('d.unit_id')} <> p.org_id`,
    } : {}),
    ...(columnsOf(db, 'duty_reviews').has('duty_id') ? {
      duty_reviews: `SELECT COUNT(*) AS n FROM duty_reviews r JOIN duties d ON d.id = r.duty_id WHERE ${orgOf('r.unit_id')} IS NOT ${orgOf('d.unit_id')}`,
    } : {}),
    ...(columnsOf(db, 'counseling_revisions').has('counseling_id') ? {
      counseling_revisions: `SELECT COUNT(*) AS n FROM counseling_revisions r JOIN counselings c ON c.id = r.counseling_id WHERE ${orgOf('r.unit_id')} IS NOT ${orgOf('c.unit_id')}`,
    } : {}),
    // What someone other than the record's Marine said, in a Unit Instance the record is no longer in. A Marine's own
    // comments go with their record (ADR-0008), so they are not counted.
    ...(columnsOf(db, 'comments').has('reply_to') ? {
      comments: `SELECT COUNT(*) AS n FROM comments c WHERE c.deleted_at IS NULL AND c.unit_id IS NOT NULL
        AND c.author_id IS NOT ${commentHostOwner(db, 'c')} AND ${across('c.unit_id', commentHostUnit(db, 'c'))}`,
    } : {}),
    ...(columnsOf(db, 'personnel_records').has('supervisor_id') ? {
      personnel_records_supervisor: `SELECT COUNT(*) AS n FROM personnel_records r WHERE r.supervisor_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM unit_members sm JOIN units su ON su.id = sm.unit_id WHERE sm.user_id = r.supervisor_id AND su.org_id = r.org_id)`,
    } : {}),
  };
  const found: Record<string, number> = {};
  for (const [kind, sql] of Object.entries(checks)) {
    const { n } = db.prepare(sql).get() as { n: number };
    if (n) found[kind] = n;
  }
  return found;
}

/**
 * Lifts the boundary's triggers, for a caller that puts them back with `instanceBoundaryTriggers` in the same
 * transaction: an archive is restored table by table, so its rows are checked whole once they are all in.
 */
export function dropInstanceBoundaryTriggers(db: Db) {
  const triggers = db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND sql LIKE '%cross_instance:%'").all() as Array<{ name: string }>;
  for (const { name } of triggers) db.exec(`DROP TRIGGER "${name}"`);
}
