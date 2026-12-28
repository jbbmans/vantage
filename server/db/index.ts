/**
 * The database: opening it, its migrations and the triggers they keep, and the copies that are the service's alone.
 * Each lives in a module of its own beside this one; these are the names the server, the scripts and the tests import.
 */

export type { Db, Migration } from './common.ts';
export { instanceBoundaryTriggers, instanceBoundaryViolations, dropInstanceBoundaryTriggers } from './boundary.ts';
export {
  workflowMessageTriggers, auditAppendOnlyTriggers, dropAuditAppendOnlyTriggers, membershipHistoryTriggers, dropMembershipHistoryTriggers,
  personnelHistoryTriggers, billetHolderTriggers, dropPersonnelHistoryTriggers, timeframeTriggers, dropTimeframeTriggers, timeframeViolations,
} from './triggers.ts';
export {
  carryLegacyAnnouncement, grantDutyReviewToStandardRoles, backfillWorkflowMessages, foundOrganizations, openMissingMembershipPeriods,
  widenRecordLineage, linkBilletsByTitle, backfillAwardRecorders, stampAttachmentUnits,
} from './backfills.ts';
export { UNIT_WINDOW_INDEXES, SCHEMA_VERSION, BUILD_MIGRATIONS, MIGRATION_CATALOG } from './migrations.ts';
export { NEW_DATABASE, AUDITED_FROM, upgradeSchema, runMigrations, migrationHistory } from './migrate.ts';
export type { MigrationRun } from './migrate.ts';
export { openDatabase, stillAtItsPath } from './open.ts';
export type { OpenOptions } from './open.ts';
export { backupDatabase, copyFilePrivate } from './privateCopy.ts';
export { metaGet, metaSet } from './upgrades.ts';
