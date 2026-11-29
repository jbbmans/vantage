import type { AppContext } from '../context.ts';
import { now } from '../lib/ids.ts';
import { HISTORY_PAGE, settingLabel, type SettingChange, type SettingHistoryPage, type SettingScope } from '../../shared/settings.ts';

/**
 * Each setting's history (ADR-0053): the value before and after every change from either console, whole, with who made
 * it, when, and who approved it when a second Vantage Administrator had to. Written beside the audit entry, never
 * instead of it, in the same transaction as the change wherever the change is one. Rows are never changed.
 */

export interface ChangeRecord {
  scope: SettingScope;
  orgId?: string | null;
  setting: string;
  itemId?: string | null;
  before: unknown;
  after: unknown;
  actorId: string | null;
  approvalId?: string | null;
  approvedBy?: string | null;
  at?: string;
}

const json = (value: unknown) => JSON.stringify(value === undefined ? null : value);

export function recordChange(ctx: AppContext, change: ChangeRecord): void {
  ctx.db.prepare(`INSERT INTO setting_changes (scope, org_id, setting, item_id, before_value, after_value, actor_id, approval_id, approved_by, at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(change.scope, change.scope === 'org' ? change.orgId ?? null : null, change.setting, change.itemId ?? null, json(change.before), json(change.after),
      change.actorId, change.approvalId ?? null, change.approvedBy ?? null, change.at ?? now());
}

/** One row for each of these settings whose value differs between the two: a save that changes nothing records nothing. */
export function recordChanges(ctx: AppContext, base: Omit<ChangeRecord, 'setting' | 'before' | 'after'>, keys: readonly string[], before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  const changed = keys.filter((key) => json(before[key]) !== json(after[key]));
  for (const key of changed) recordChange(ctx, { ...base, setting: key, before: before[key], after: after[key] });
  return changed;
}

interface Row { id: number; setting: string; item_id: string | null; before_value: string; after_value: string; at: string; actor: string | null; approver: string | null }

const COLUMNS = `c.id, c.setting, c.item_id, c.before_value, c.after_value, c.at,
  NULLIF(TRIM(a.first_name || ' ' || a.last_name), '') AS actor, NULLIF(TRIM(p.first_name || ' ' || p.last_name), '') AS approver`;
const JOINS = 'LEFT JOIN users a ON a.id = c.actor_id LEFT JOIN users p ON p.id = c.approved_by';

const parsed = (text: string): unknown => { try { return JSON.parse(text); } catch { return null; } };

function view(scope: SettingScope, row: Row): SettingChange {
  return {
    id: row.id, setting: row.setting, label: settingLabel(scope, row.setting), itemId: row.item_id,
    before: parsed(row.before_value), after: parsed(row.after_value), actor: row.actor, approvedBy: row.approver, at: row.at,
  };
}

const where = (scope: SettingScope) => (scope === 'org' ? "c.scope = 'org' AND c.org_id = ?" : "c.scope = 'platform' AND c.org_id IS NULL AND ? IS NULL");

/**
 * A history, newest first, a page at a time: every setting's, one setting's (a limit is `limits.<key>`), one item's, or
 * every setting under a prefix (`limits.`). `before` is the id the previous page ended at.
 */
export function settingHistory(ctx: AppContext, scope: SettingScope, orgId: string | null, filter: { setting?: string | null; prefix?: string | null; itemId?: string | null; before?: number | null; limit?: number } = {}): SettingHistoryPage {
  const limit = Math.min(Math.max(filter.limit ?? HISTORY_PAGE, 1), HISTORY_PAGE);
  const clauses = [where(scope)];
  const params: Array<string | number | null> = [scope === 'org' ? orgId : null];
  if (filter.setting) { clauses.push('c.setting = ?'); params.push(filter.setting); }
  if (filter.prefix) { clauses.push('substr(c.setting, 1, length(?)) = ?'); params.push(filter.prefix, filter.prefix); }
  if (filter.itemId) { clauses.push('c.item_id = ?'); params.push(filter.itemId); }
  if (filter.before) { clauses.push('c.id < ?'); params.push(filter.before); }
  const rows = ctx.db.prepare(`SELECT ${COLUMNS} FROM setting_changes c ${JOINS} WHERE ${clauses.join(' AND ')} ORDER BY c.id DESC LIMIT ?`).all(...params, limit + 1) as Row[];
  const page = rows.slice(0, limit).map((row) => view(scope, row));
  return { changes: page, next: rows.length > limit ? page.at(-1)!.id : null };
}

/** The newest change to each of these settings, for the "changed by" beside each value. A setting never changed is absent. */
export function latestChanges(ctx: AppContext, scope: SettingScope, orgId: string | null, settings: readonly string[]): Record<string, SettingChange> {
  if (!settings.length) return {};
  const rows = ctx.db.prepare(`SELECT ${COLUMNS} FROM (
        SELECT c.id, ROW_NUMBER() OVER (PARTITION BY c.setting ORDER BY c.id DESC) AS n FROM setting_changes c
         WHERE ${where(scope)} AND c.setting IN (${settings.map(() => '?').join(', ')})
      ) latest JOIN setting_changes c ON c.id = latest.id ${JOINS} WHERE latest.n = 1`)
    .all(scope === 'org' ? orgId : null, ...settings) as Row[];
  return Object.fromEntries(rows.map((row) => [row.setting, view(scope, row)]));
}
