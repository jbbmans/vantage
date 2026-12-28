import type { AppContext, SessionUser } from '../context.ts';
import { whoActs } from '../context.ts';
import { now } from '../lib/ids.ts';
import { badRequest, conflict, notFound } from '../lib/errors.ts';
import { stillAtItsPath } from '../db/index.ts';
import { upgradeHistory, updateUpgrade, type UpgradeRecord } from '../db/upgrades.ts';
import { audit, recentChainCheck, verifyAuditChain, type ChainCheck } from './audit.ts';
import { backupHistory, markBackupsAudited } from './backupLog.ts';
import { drillHistory, markDrillsAudited, type DrillRecord } from './drillLog.ts';
import { notify, notifyOrg, notifyStaff } from './notifications.ts';
import { chainPoint, checkLineage, lineageFinding, markRestoreAudited, readLineage, restoreHistory, writeLineageFile, type RestoreRecord } from './restoreLog.ts';
import type { RestoreStatus } from '../../shared/api/platform.ts';

/**
 * What the service writes into the audit trail about its own upgrades, backups and restores (ADR-0014), and the lineage
 * it keeps beside its database. Upgrades and restores happen before the service can write an entry (a migration runs as
 * the database opens; a restore runs with the service stopped), and a backup taken on the server is made by a script
 * that does not hold the key the trail is sealed with. Each leaves a record in the database instead, and the running
 * service audits it once, marking the record in the same transaction.
 */

const activeInstances = (ctx: AppContext) =>
  ctx.db.prepare("SELECT id, name FROM organizations WHERE status = 'active' ORDER BY name").all() as Array<{ id: string; name: string }>;
const userExists = (ctx: AppContext, id: string | null | undefined) => Boolean(id && ctx.db.prepare('SELECT 1 FROM users WHERE id = ?').get(id));
const lossText = (changes: Array<{ table: string; before: number; after: number | null }>) =>
  changes.slice(0, 8).map((c) => `${c.table} ${c.before} to ${c.after ?? 'gone'}`).join(', ') + (changes.length > 8 ? `, and ${changes.length - 8} more` : '');

/** The copy the start kept before it migrated (ADR-0041), as an upgrade entry names it. */
const copied = (record: UpgradeRecord) => (record.copy
  ? `; copied first to ${record.copy.file} (SHA-256 ${record.copy.sha256})${record.copy.trail?.ok === false ? ", whose audit trail does not verify, as the database's did not, so a restore refuses it" : ''}`
  : '');

/** Audits each schema upgrade this database recorded and has not audited: one entry for the service, one per Unit Instance that lost rows. */
export function auditUpgrades(ctx: AppContext) {
  for (const record of upgradeHistory(ctx.db).filter((r) => !r.audited)) {
    const schema = `schema ${record.schema.from} to ${record.schema.to}`;
    // Rows a migration said it would remove are named in the service's entry; they are no Unit Instance's loss.
    const losses = record.instances.map((i) => ({ org_id: i.org_id, changes: i.changes.filter((c) => !c.intended) })).filter((i) => i.changes.length > 0);
    ctx.db.transaction(() => {
      if (record.status === 'failed') {
        audit(ctx, { actor_id: null, action: 'upgrade_failed', entity: 'schema', entity_id: String(record.failed?.id ?? record.schema.to), detail: `${record.failed?.name ?? 'a migration'} failed under ${record.version} at ${record.at} and was rolled back; the database stayed at schema ${record.schema.to}${copied(record)}: ${record.failed?.error ?? 'no error recorded'}`.slice(0, 1000) });
      } else {
        const lost = record.service.filter((c) => !c.intended);
        const removed = record.service.filter((c) => c.intended);
        const lossy = record.status === 'changed';
        const kept = removed.length ? `no table lost rows but those a migration removed on purpose: ${lossText(removed)}` : 'no table lost rows';
        audit(ctx, {
          actor_id: null, action: lossy ? 'upgrade_rows_lost' : 'upgrade_verified', entity: 'schema', entity_id: String(record.schema.to),
          detail: `${schema} under ${record.version}, ${record.checked} tables counted before and after in ${record.ms} ms: ${lossy ? `fewer rows in ${lost.length ? lossText(lost) : `${losses.length} Unit Instances`}` : kept}${copied(record)}`,
        });
        for (const instance of losses) {
          audit(ctx, { actor_id: null, action: 'upgrade_rows_lost', category: 'enterprise', entity: 'schema', entity_id: String(record.schema.to), org_id: instance.org_id, detail: `${schema} under ${record.version} left this Unit Instance with fewer rows: ${lossText(instance.changes)}` });
        }
      }
      updateUpgrade(ctx.db, record.id, (r) => ({ ...r, audited: true }));
    }).immediate();
    if (record.status === 'verified') continue;
    const title = record.status === 'failed' ? `An upgrade of Vantage failed at ${record.failed?.name ?? 'a migration'}` : `The upgrade to schema ${record.schema.to} left fewer rows`;
    notifyStaff(ctx, 'platform.view', { kind: 'system', title, message: 'Review it on the Database page before relying on the data.', actionUrl: '/admin/database', dedupeKey: `upgrade:${record.id}` });
    for (const instance of losses) {
      notifyOrg(ctx, instance.org_id, 'org.owners', { kind: 'system', title: 'A Vantage upgrade changed your Unit Instance’s records', message: `Some tables hold fewer rows than before the upgrade to schema ${record.schema.to}. Vantage staff have been told.`, actionUrl: `/console/${instance.org_id}/operations`, dedupeKey: `upgrade:${record.id}:${instance.org_id}` });
    }
  }
}

/** A Vantage Administrator says an upgrade's losses or failure were looked at, and what was found. */
export function reviewUpgrade(ctx: AppContext, user: SessionUser, id: string, note: string, ip?: string): UpgradeRecord {
  const record = upgradeHistory(ctx.db).find((r) => r.id === id);
  if (!record) throw notFound('No such upgrade.');
  if (record.status === 'verified') throw badRequest('That upgrade lost nothing; there is nothing to review.', { code: 'upgrade_verified' });
  if (record.reviewed) throw conflict('That upgrade was already reviewed.', 'upgrade_reviewed');
  const byName = whoActs(user);
  let updated: UpgradeRecord | null = null;
  ctx.db.transaction(() => {
    updated = updateUpgrade(ctx.db, id, (r) => ({ ...r, reviewed: { at: now(), by: user.id, byName, note } }));
    audit(ctx, { actor_id: user.id, action: 'upgrade_reviewed', entity: 'schema', entity_id: String(record.schema.to), detail: `${record.status} upgrade of ${record.at.slice(0, 16)} (schema ${record.schema.from} to ${record.schema.to}): ${note}`, ip });
    // Each Unit Instance the upgrade left with fewer rows has the review in its own trail, beside the loss.
    for (const instance of record.instances) {
      if (!ctx.db.prepare('SELECT 1 FROM organizations WHERE id = ?').get(instance.org_id)) continue;
      audit(ctx, { actor_id: user.id, action: 'upgrade_reviewed', category: 'enterprise', entity: 'schema', entity_id: String(record.schema.to), org_id: instance.org_id, detail: `Vantage reviewed the upgrade to schema ${record.schema.to} of ${record.at.slice(0, 16)}: ${note}`, ip });
    }
  }).immediate();
  return updated!;
}

/**
 * Audits each backup `scripts/backup.ts` recorded and the trail does not hold yet (ADR-0014). The script writes its record
 * with `audited: false`; this writes the entry and marks it in one transaction, so a backup is audited once.
 */
export function auditServerBackups(ctx: AppContext): number {
  const due = backupHistory(ctx.db).filter((r) => r.method === 'server' && r.audited === false);
  if (!due.length) return 0;
  ctx.db.transaction(() => {
    const keys = new Set<string>();
    // Read again inside the write lock: another process may have audited them already.
    for (const r of backupHistory(ctx.db).filter((b) => b.method === 'server' && b.audited === false)) {
      audit(ctx, { actor_id: null, action: 'backup', entity: 'database', entity_id: r.file, detail: `taken on the server with the backup script at ${r.at}: ${r.bytes ?? 'unknown'} bytes${r.seq ? `, through audit entry ${r.seq}` : ''}${r.file ? `, as ${r.file}` : ''}${r.sha256 ? `; checked, SHA-256 ${r.sha256}` : ''}${r.trail === 'broken' ? '; its audit trail does not verify' : ''}` });
      keys.add(`${r.at}|${r.file}`);
    }
    markBackupsAudited(ctx.db, (r) => keys.has(`${r.at}|${r.file}`));
  }).immediate();
  return due.length;
}

const drillText = (r: DrillRecord) => {
  const what = `${r.kind === 'dry_run' ? 'A dry run of a restore' : 'A restore drill'} of ${r.backup.file}${r.backup.sha256 ? ` (SHA-256 ${r.backup.sha256})` : ''}`;
  if (!r.ok && r.refused) return `${what} was refused at ${r.at}, before the backup was rehearsed: ${r.failure ?? 'no reason recorded'}`;
  if (!r.ok && r.stopped) return `${what} stopped at ${r.at} before it finished: ${r.failure ?? 'no reason recorded'}`;
  if (!r.ok) return `${what} failed at ${r.at}: ${r.failure ?? 'no reason recorded'}`;
  const held = r.backup.schema ? `; it holds schema ${r.backup.schema}${r.backup.seq ? ` through audit entry ${r.backup.seq}` : ''}` : '';
  const upgraded = r.upgraded ? `, upgraded to schema ${r.upgraded.to}` : '';
  const undo = r.wouldUndo ? `; restoring it would undo ${r.wouldUndo.entries} audit entries${r.wouldUndo.changes ? `, ${r.wouldUndo.changes} of them changes to accounts, authority or holds` : ''}` : r.sameDatabase === false ? '; it is of another database' : '';
  return `${what} passed at ${r.at} under ${r.version}${held}: restored into a scratch copy${upgraded}, opened and checked, the trail verifying over ${r.trail ?? 0} entries${undo}${r.by ? `; named ${r.by} as authorizing` : ''}${r.hostUser ? `; run as ${r.hostUser}` : ''}`;
};

/**
 * Audits each restore drill the restore script recorded (ADR-0041): one platform entry each, written and marked in one
 * transaction. A drill that failed is also told to Vantage staff who hold the backups, since the backup it rehearsed
 * would not restore.
 */
export function auditDrills(ctx: AppContext): number {
  const due = drillHistory(ctx.db).filter((r) => !r.audited);
  if (!due.length) return 0;
  const done = new Set<string>();
  const failed: DrillRecord[] = [];
  ctx.db.transaction(() => {
    // Read again inside the write lock: another process may have audited them already.
    for (const r of drillHistory(ctx.db).filter((d) => !d.audited)) {
      audit(ctx, { actor_id: null, action: 'restore_drill', entity: 'database', entity_id: r.id, detail: drillText(r).slice(0, 1000) });
      done.add(r.id);
      // A refusal for who authorized it, another database or room says nothing about the backup: no one is told it failed.
      if (!r.ok && !r.refused) failed.push(r);
    }
    markDrillsAudited(ctx.db, done);
  }).immediate();
  for (const r of failed) {
    const next = r.stopped ? 'It stopped before it finished, so it says nothing yet about the backup: put right what stopped it, then drill it again.' : 'Take a new backup and drill it before relying on this one.';
    notifyStaff(ctx, 'platform.data', { kind: 'system', title: `A restore drill of ${r.backup.file} ${r.stopped ? 'stopped' : 'failed'}`, message: `${r.failure ?? 'No reason was recorded.'} ${next}`.slice(0, 500), actionUrl: '/admin/data', dedupeKey: `drill:${r.id}` });
  }
  return done.size;
}

/** One sentence on what happened to the database, ending with its full stop. */
const restoreSummary = (r: RestoreRecord) => {
  const to = r.restored.at ? `the state of ${r.restored.at.slice(0, 16).replace('T', ' ')} UTC` : 'a database with no audit entries';
  if (r.method === 'detected') {
    const found = r.finding === 'other_database' ? 'another database was put in its place' : r.finding === 'different_entry' ? 'its audit chain no longer holds the entry the service last noted' : 'it was put back to before the entry the service last noted';
    return `The database was replaced outside Vantage’s restore command: ${found}. It now holds ${to}.`;
  }
  return `The database was restored from a backup to ${to}.`;
};

/**
 * Audits each restore or replacement this database recorded and has not audited: one enterprise entry, and one in each
 * active Unit Instance's trail, since every Unit Instance on the database went back with it. Vantage staff and each Unit
 * Instance's Lead Unit Managers are told. An archive import is audited as it happens (instance_import), so its record is
 * only marked.
 */
export function auditRestores(ctx: AppContext) {
  for (const r of restoreHistory(ctx.db).filter((x) => !x.audited)) {
    if (r.method === 'archive') { ctx.db.transaction(() => markRestoreAudited(ctx.db, r.id)).immediate(); continue; }
    const detected = r.method === 'detected';
    const actor = r.by?.id && userExists(ctx, r.by.id) ? r.by.id : null;
    // A replacement found at start knows only what the lineage last noted, so what it undid is at least that much.
    const n = r.lost?.entries ?? 0;
    const lost = r.lost ? ` ${detected ? 'At least ' : ''}${n} audit ${n === 1 ? 'entry' : 'entries'} after it ${n === 1 ? 'was' : 'were'} undone${r.undone?.count ? `, ${r.undone.count} of them changes to accounts, authority or holds` : ''}.` : '';
    const who = r.method === 'script' ? ` Authorized by ${r.by?.name ?? 'an unknown administrator'} (${r.by?.username ?? 'unknown'}), run as ${r.hostUser ?? 'an unknown host account'}${r.change ? ` under ${r.change}` : ''}: ${r.reason ?? 'no reason given'}.` : '';
    const instances = activeInstances(ctx);
    ctx.db.transaction(() => {
      audit(ctx, { actor_id: actor, action: detected ? 'database_replaced' : 'database_restored', entity: 'database', entity_id: r.id, detail: `${restoreSummary(r)}${lost}${who}${r.safetyCopy ? ` The replaced database was kept as ${r.safetyCopy}.` : ''}` });
      // Keys the restore moved to the current VANTAGE_SECRET are a rotation, as a start that moves them records one.
      if (r.rotated) audit(ctx, { actor_id: actor, action: 'secret_rotated', entity: 'database', entity_id: r.id, detail: `VANTAGE_SECRET changed with the restore: ${r.rotated.chainKey ? 'the audit chain key wrapped under it, ' : ''}${r.rotated.resealed} stored secret${r.rotated.resealed === 1 ? '' : 's'} sealed again` });
      for (const org of instances) {
        const own = r.lost?.instances?.[org.id];
        audit(ctx, { actor_id: actor, action: detected ? 'database_replaced' : 'database_restored', category: 'enterprise', entity: 'database', entity_id: r.id, org_id: org.id, detail: `${restoreSummary(r)}${own !== undefined ? ` ${own} of this Unit Instance’s audit entries after it were undone.` : r.lost ? ' None of this Unit Instance’s audit entries were undone.' : ''}${r.method === 'script' ? ` Reason: ${r.reason ?? 'none given'}.` : ''}` });
      }
      markRestoreAudited(ctx.db, r.id);
    }).immediate();
    const title = detected ? 'The Vantage database was replaced outside the restore command' : 'The Vantage database was restored from a backup';
    const undone = r.undone?.count ? ` ${r.undone.count} changes to accounts, authority or holds made after it are undone` : '';
    const dedupeKey = `restore:${r.id}`;
    // What was undone is listed on Backup and restore, for those who hold the backups. The other staff are sent to
    // Instance operations, which shows the restore; the key keeps the first from being told again as one of them.
    notifyStaff(ctx, 'platform.data', { kind: 'system', title, message: `${restoreSummary(r)}${undone && `${undone}; review them under Backup and restore.`}`, actionUrl: '/admin/data', dedupeKey });
    notifyStaff(ctx, 'platform.view', { kind: 'system', title, message: `${restoreSummary(r)}${undone && `${undone}.`}`, actionUrl: '/admin/instances', dedupeKey });
    for (const org of instances) {
      const own = r.lost?.instances?.[org.id];
      notifyOrg(ctx, org.id, 'org.owners', { kind: 'system', title: `${org.name} went back to an earlier state`, message: `${restoreSummary(r)}${own ? ` ${own} of your Unit Instance’s audited actions after it are undone; check the roles, members and holds you changed since.` : ''}`, actionUrl: `/console/${org.id}/operations`, dedupeKey: `restore:${r.id}:${org.id}` });
    }
    if (actor) notify(ctx, actor, { kind: 'system', title: 'The restore you authorized is in place', message: restoreSummary(r), actionUrl: '/admin/data', dedupeKey: `restore-by:${r.id}` });
  }
}

const lastWritten = new WeakMap<AppContext, { key: string; at: string }>();
const keeps = (ctx: AppContext) => (ctx.config.accessMode === 'demo' ? null : ctx.config.operations.lineageFile);

/**
 * At start, before anything is written to the trail: records a database put in place outside the restore command. A
 * demo database is synthetic and is rewritten as workspaces end, so it keeps no lineage.
 */
export function detectReplacement(ctx: Pick<AppContext, 'db' | 'config'>) {
  const file = ctx.config.accessMode === 'demo' ? null : ctx.config.operations.lineageFile;
  const found = checkLineage(ctx.db, file);
  if (found) console.warn(`This database is not the one the service last ran: ${found.finding}. It is recorded, audited and Vantage staff are told.`);
  return found;
}

/**
 * Notes the newest audit entry beside the database, when it changed since the last note. A server whose file is no longer
 * at its path notes it only while the lineage there is still its own database's. After a reset the lineage is gone, or is
 * the new database's, and noting the old one would have the next start take the operator's own reset for a replacement.
 * After a copy put over the file by hand the lineage is still there, and the work done since is what the copy lacks.
 *
 * A trail that no longer holds the entry the lineage names leaves the lineage as it is: written over, the next start
 * would have nothing to compare. A start, an import and starting over have changed the trail on purpose, and force it.
 */
export function writeLineage(ctx: AppContext, { force = false } = {}) {
  const file = keeps(ctx);
  if (!file) return null;
  const point = chainPoint(ctx.db);
  if (!stillAtItsPath(ctx.db) && readLineage(file)?.database_id !== point.database_id) return null;
  const key = `${point.database_id}|${point.seq}|${point.hash}`;
  if (!force && (lastWritten.get(ctx)?.key === key || lineageConflict(ctx))) return null;
  const lineage = writeLineageFile(file, point);
  lastWritten.set(ctx, { key, at: lineage.at });
  return lineage;
}

const CONFLICTS = {
  other_database: 'the audit entry last noted beside the database is another database’s',
  missing_entry: 'the audit trail does not hold the entry last noted beside the database',
  different_entry: 'the audit trail holds a different entry from the one last noted beside the database',
} as const;

/**
 * How the trail contradicts the lineage kept beside the database, or null. A database whose file is no longer at its
 * path is not compared: the lineage there may be the file's that took its place.
 */
export function lineageConflict(ctx: AppContext): string | null {
  const lineage = readLineage(keeps(ctx));
  const finding = lineage && stillAtItsPath(ctx.db) ? lineageFinding(ctx.db, lineage) : null;
  return finding ? CONFLICTS[finding] : null;
}

/**
 * The chain's check beside the lineage's: a chain proves the entries it holds, not that none before them is gone, so a
 * trail is called intact only when it also holds the entry last noted. An import checks the chain it brings by itself.
 */
function againstLineage<Chain extends ChainCheck>(ctx: AppContext, chain: Chain): Chain {
  const reason = chain.ok ? lineageConflict(ctx) : null;
  return reason ? { ...chain, ok: false, reason } : chain;
}

/** A fresh check of the whole trail, as the integrity page and the maintenance task run it. */
export const verifyAuditTrail = (ctx: AppContext) => againstLineage(ctx, verifyAuditChain(ctx));
/** The same with the chain's answer of the last minute, as the health report and the console's pages show it. */
export const recentTrailCheck = (ctx: AppContext) => againstLineage(ctx, recentChainCheck(ctx));

/** The scheduled job's run, in a sentence: a lineage that is not kept, or a database file that is gone, is not a quiet minute. */
export function runLineageJob(ctx: AppContext): string {
  if (!keeps(ctx)) return 'Not written: this service keeps no lineage.';
  const wrote = Boolean(writeLineage(ctx));
  if (stillAtItsPath(ctx.db)) return wrote ? 'Lineage brought up to date.' : lineageConflict(ctx) ? 'Left as it was: the audit trail does not hold the entry it names.' : 'Nothing new to write.';
  return `${wrote ? 'Lineage brought up to date, but' : 'Not written:'} the database file was removed or replaced while the service was running, so work saved since then is lost when it stops.`;
}

/** For the operations views: the restores this database records, newest first, and whether its lineage is kept. */
export function restoreStatus(ctx: AppContext): RestoreStatus {
  const history = [...restoreHistory(ctx.db)].reverse();
  const subjects = [...new Set(history.flatMap((r) => (r.undone?.entries ?? []).map((e) => e.subject_id).filter((id): id is string => Boolean(id))))];
  const usernames = subjects.length
    ? Object.fromEntries((ctx.db.prepare('SELECT id, username FROM users WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(subjects)) as Array<{ id: string; username: string }>).map((u) => [u.id, u.username]))
    : {};
  return { history, lineage: { kept: Boolean(keeps(ctx)), writtenAt: lastWritten.get(ctx)?.at ?? null }, usernames };
}
