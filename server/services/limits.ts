import type { AppConfig } from '../config.ts';
import type { AppContext, SessionUser } from '../context.ts';
import { HttpError, badRequest, conflict, forbidden, notFound } from '../lib/errors.ts';
import { newId, now } from '../lib/ids.ts';
import { staffWith } from '../authz/platform.ts';
import { LIMITS, LIMIT_APPROVAL_HOURS, formatLimit, limitSetting, limitSpec, type LimitKey, type LimitSpec } from '../../shared/limits.ts';
import type { LimitApproval, LimitsView } from '../../shared/api/platform.ts';
import { audit } from './audit.ts';
import { notify } from './notifications.ts';
import { latestChanges, recordChange } from './settingHistory.ts';

/**
 * Operational limits changed while the service runs (ADR-0053). The deployment sets each one, and that value is its
 * ceiling: a Vantage Administrator may lower it from the console, never raise it past what the deployment allows, and
 * never below the floor at which the service would stop working for the people it limits. A deployment that later
 * lowers its variable wins at once. The security-relevant ones change only once a second Vantage Administrator approves,
 * as ADR-0013 has a change to how somebody signs in approved: asked with a reason, answered by another holder of
 * platform.settings, used once by the one who asked, for exactly the value approved, within a day of asking.
 */

const CEILING_OF: Record<LimitKey, (config: AppConfig) => number> = {
  attachmentMaxBytes: (c) => c.attachments.maxBytes,
  attachmentsPerRecord: (c) => c.attachments.maxPerRecord,
  intakeMaxBytes: (c) => c.intake.maxBytes,
  intakeBytesPerUser: (c) => c.intake.maxBytesPerUser,
  recordImportMaxBytes: (c) => c.recordImports.maxBytes,
  aiDailyTokens: (c) => c.ai.dailyTokenBudget,
  aiDailyTokensPerUser: (c) => c.ai.perUserDailyTokens,
  aiRequestsPerMinute: (c) => c.ai.requestsPerMinute,
  aiRequestsPerUserPerMinute: (c) => c.ai.perUserRequestsPerMinute,
  idleMinutes: (c) => c.sessions.idleMinutes,
  staffIdleMinutes: (c) => c.sessions.operatorIdleMinutes,
  sessionHours: (c) => c.sessions.absoluteHours,
  stepUpMinutes: (c) => c.sessions.sudoMinutes,
  sessionsPerPerson: (c) => c.sessions.maxActive,
  lockoutAttempts: (c) => c.security.lockoutAttempts,
  changesPer15Minutes: (c) => c.limits.mutationsPer15Minutes,
  consoleReadsPer15Minutes: (c) => c.limits.consoleReadsPer15Minutes,
};

/**
 * Read through a Map: a key that arrives in a request (a draft names its limit) reaches one of the functions above or
 * nothing, never a function every object inherits, such as `constructor`.
 */
const CEILINGS = new Map(Object.entries(CEILING_OF) as [LimitKey, (config: AppConfig) => number][]);

const specOf = (key: LimitKey) => limitSpec(key) as LimitSpec;

/** The deployment's value: the most the console may set. A key that names no limit is refused. */
export function ceilingOf(ctx: Pick<AppContext, 'config'>, key: LimitKey): number {
  const ceiling = CEILINGS.get(key);
  if (typeof ceiling === 'function') return ceiling(ctx.config);
  throw badRequest('There is no such limit.');
}

/** The least the console may set; a deployment set below the floor holds its own value. */
export const floorOf = (ctx: Pick<AppContext, 'config'>, key: LimitKey) => Math.min(specOf(key).floor, ceilingOf(ctx, key));

/** The limit in force: the console's value, held between the floor and the deployment's value. */
export function limitOf(ctx: Pick<AppContext, 'config' | 'runtime'>, key: LimitKey): number {
  const ceiling = ceilingOf(ctx, key);
  const set = ctx.runtime.limits?.[key];
  if (typeof set !== 'number' || !Number.isSafeInteger(set)) return ceiling;
  return Math.min(ceiling, Math.max(floorOf(ctx, key), set));
}

/** A value in words, or what following the deployment means. */
const shown = (ctx: AppContext, key: LimitKey, value: number | null) =>
  value === null ? `the deployment's value (${formatLimit(specOf(key).unit, ceilingOf(ctx, key))})` : formatLimit(specOf(key).unit, value);

/** Who may answer a request to change a security-relevant limit: another holder of platform.settings. */
const approversFor = (ctx: AppContext, requesterId: string) => staffWith(ctx, 'platform.settings').filter((id) => id !== requesterId);

export type { LimitApproval };

const SELECT = `SELECT a.*, r.first_name || ' ' || r.last_name AS requested_by_name, d.first_name || ' ' || d.last_name AS decided_by_name
  FROM limit_approvals a JOIN users r ON r.id = a.requested_by LEFT JOIN users d ON d.id = a.decided_by`;

/** Requests not used by the time they lapse are closed, so nothing reads an old approval as live. */
function expireApprovals(ctx: AppContext) {
  ctx.db.prepare("UPDATE limit_approvals SET status = 'expired' WHERE status IN ('pending', 'approved') AND expires_at <= ?").run(now());
}

function load(ctx: AppContext, id: string): LimitApproval {
  expireApprovals(ctx);
  const row = ctx.db.prepare(`${SELECT} WHERE a.id = ?`).get(id) as LimitApproval | undefined;
  if (!row) throw notFound('No such request.');
  return row;
}

/** The Limits page: each limit with its ceiling, floor and value in force, its last change, and the requests to change one. */
export function limitsView(ctx: AppContext, viewer: SessionUser): LimitsView {
  expireApprovals(ctx);
  const last = latestChanges(ctx, 'platform', null, LIMITS.map((l) => limitSetting(l.key)));
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const approvals = ctx.db.prepare(`${SELECT} WHERE a.status IN ('pending', 'approved') OR a.requested_at >= ?
    ORDER BY CASE a.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, a.requested_at DESC LIMIT 100`).all(since) as LimitApproval[];
  return {
    limits: LIMITS.map((spec) => {
      const key = spec.key as LimitKey;
      const ceiling = ceilingOf(ctx, key);
      const saved = ctx.runtime.limits?.[key];
      const set = typeof saved === 'number' ? saved : null;
      return {
        key, group: spec.group, label: spec.label, hint: spec.hint, unit: spec.unit, env: spec.env, security: spec.security,
        lowering: 'lowering' in spec ? spec.lowering : null,
        floor: floorOf(ctx, key), ceiling, set, value: limitOf(ctx, key),
        // Set higher than the deployment now allows: the deployment's value is in force until somebody changes it.
        held: set !== null && set > ceiling,
        lastChange: last[limitSetting(key)] ?? null,
      };
    }),
    approvals,
    approvers: approversFor(ctx, viewer.id).length,
    approvalHours: LIMIT_APPROVAL_HOURS,
  };
}

/** Refuses a value the console may not set, with the bound it crossed. A draft is checked here too (ADR-0075). */
export function checkValue(ctx: AppContext, key: LimitKey, value: number | null) {
  if (value === null) return;
  const spec = specOf(key);
  const ceiling = ceilingOf(ctx, key);
  const floor = floorOf(ctx, key);
  if (!Number.isSafeInteger(value)) throw badRequest('A limit is a whole number.', { fieldErrors: { value: 'A whole number.' } });
  if (value > ceiling) {
    throw new HttpError(400, `The deployment allows at most ${formatLimit(spec.unit, ceiling)} (${spec.env}). The console may lower it, never raise it; the hosting team raises it there.`, 'above_ceiling', { fieldErrors: { value: `At most ${formatLimit(spec.unit, ceiling)}.` }, ceiling });
  }
  if (value < floor) {
    throw new HttpError(400, `${spec.label} goes no lower than ${formatLimit(spec.unit, floor)} here; below that the service stops working for the people it limits.`, 'below_floor', { fieldErrors: { value: `At least ${formatLimit(spec.unit, floor)}.` }, floor });
  }
}

/**
 * Lowering idle minutes, session hours or the confirmation's length applies to the sessions already open: their stored
 * deadlines move in by as much, in the transaction that saves the change, so a tighter control is in force at once.
 * Raising one changes nothing already open. Returns how many sessions now end sooner.
 */
function tightenSessions(ctx: AppContext, key: LimitKey, before: number, after: number): number {
  if (after >= before || !['idleMinutes', 'staffIdleMinutes', 'sessionHours', 'stepUpMinutes'].includes(key)) return 0;
  if (ctx.config.accessMode === 'demo' && key !== 'sessionHours' && key !== 'stepUpMinutes') return 0;
  const rows = ctx.db.prepare(`SELECT s.id, s.created_at, s.last_used_at, s.expires_at, s.absolute_expires_at, s.sudo_until,
      EXISTS (SELECT 1 FROM platform_roles p WHERE p.user_id = s.user_id) AS staff FROM sessions s`).all() as Array<{ id: string; created_at: string; last_used_at: string; expires_at: string; absolute_expires_at: string; sudo_until: string | null; staff: number }>;
  const iso = (ms: number) => new Date(ms).toISOString();
  const update = ctx.db.prepare('UPDATE sessions SET expires_at = ?, absolute_expires_at = ?, sudo_until = ? WHERE id = ?');
  const nowMs = Date.now();
  let moved = 0;
  for (const row of rows) {
    let expires = Date.parse(row.expires_at);
    let absolute = Date.parse(row.absolute_expires_at);
    let sudo = row.sudo_until ? Date.parse(row.sudo_until) : null;
    if (key === 'idleMinutes' || key === 'staffIdleMinutes') {
      if (key === 'staffIdleMinutes' && !row.staff) continue;
      expires = Math.min(expires, Date.parse(row.last_used_at) + idleMinutes(ctx, Boolean(row.staff)) * 60_000);
    }
    if (key === 'sessionHours') absolute = Math.min(absolute, Date.parse(row.created_at) + after * 3_600_000);
    expires = Math.min(expires, absolute);
    if (key === 'stepUpMinutes' && sudo !== null && sudo > nowMs) sudo -= (before - after) * 60_000;
    const next = { expires: iso(expires), absolute: iso(absolute), sudo: sudo === null ? null : iso(sudo) };
    if (next.expires === row.expires_at && next.absolute === row.absolute_expires_at && next.sudo === row.sudo_until) continue;
    update.run(next.expires, next.absolute, next.sudo, row.id);
    moved += 1;
  }
  return moved;
}

/** How long a session may sit unused: Vantage staff's never longer than anyone else's. */
export function idleMinutes(ctx: Pick<AppContext, 'config' | 'runtime'>, isStaff: boolean): number {
  // A synthetic demo holds nothing real, and its workspace is thrown away when the session ends.
  if (ctx.config.accessMode === 'demo') return ctx.config.demo.ttlHours * 60;
  const everyone = limitOf(ctx, 'idleMinutes');
  return isStaff ? Math.min(limitOf(ctx, 'staffIdleMinutes'), everyone) : everyone;
}

interface UsedApproval { id: string; approverId: string; approverName: string }

/**
 * Called inside the transaction that saves a security-relevant limit: an approved request this Vantage Administrator
 * made for this limit and exactly this value, unused and in time, used up here, so the change and its approval commit or
 * roll back together.
 */
function useApproval(ctx: AppContext, actor: SessionUser, key: LimitKey, value: number | null, approvalId: string | null | undefined): UsedApproval {
  if (!approvalId) {
    throw new HttpError(403, 'This limit is a security control, so a second Vantage Administrator approves the change first. Ask for approval, saying why.', 'approval_required', { setting: key });
  }
  const at = now();
  const row = ctx.db.prepare(`${SELECT} WHERE a.id = ?`).get(approvalId) as LimitApproval | undefined;
  const fits = row && row.status === 'approved' && row.expires_at > at && !row.used_at && row.requested_by === actor.id && row.setting === key && (row.value ?? null) === value && row.decided_by;
  if (!fits) throw new HttpError(403, 'That approval does not cover this change: it must be approved, unused, in time, and asked by you for this limit and this value.', 'approval_required', { setting: key });
  const used = ctx.db.prepare("UPDATE limit_approvals SET status = 'used', used_at = ? WHERE id = ? AND status = 'approved' AND used_at IS NULL AND expires_at > ?").run(at, row.id, at).changes;
  if (!used) throw new HttpError(403, 'That approval has already been used.', 'approval_required', { setting: key });
  return { id: row.id, approverId: row.decided_by!, approverName: row.decided_by_name?.trim() || 'another Vantage Administrator' };
}

/**
 * Saves a limit, or with null gives it the deployment's value back. A value above the deployment's or below the floor is
 * refused, and so is a security-relevant change without its approval. Saving what is already set changes nothing and
 * records nothing.
 */
export function setLimit(ctx: AppContext, actor: SessionUser, key: LimitKey, value: number | null, approvalId: string | null | undefined, ip?: string | null) {
  const spec = specOf(key);
  checkValue(ctx, key, value);
  const saved = ctx.runtime.limits?.[key];
  const before = typeof saved === 'number' ? saved : null;
  if (before === value) return { changed: false, sessions: 0 };
  const inForce = limitOf(ctx, key);
  const previous = structuredClone(ctx.runtime.limits ?? {});
  let result = { changed: true, sessions: 0 };
  try {
    ctx.db.transaction(() => {
      const approval = spec.security ? useApproval(ctx, actor, key, value, approvalId) : null;
      const limits = { ...previous };
      if (value === null) delete limits[key]; else limits[key] = value;
      ctx.runtime.limits = limits;
      ctx.saveRuntime();
      result = { changed: true, sessions: tightenSessions(ctx, key, inForce, limitOf(ctx, key)) };
      recordChange(ctx, { scope: 'platform', setting: limitSetting(key), before, after: value, actorId: actor.id, approvalId: approval?.id ?? null, approvedBy: approval?.approverId ?? null });
      audit(ctx, {
        actor_id: actor.id, action: 'limit_changed', category: 'enterprise', entity: 'platform', entity_id: limitSetting(key),
        detail: `${spec.label}: ${shown(ctx, key, before)} → ${shown(ctx, key, value)}${approval ? `; approved by ${approval.approverName}` : ''}${result.sessions ? `; ${result.sessions} open session${result.sessions === 1 ? '' : 's'} shortened` : ''}`.slice(0, 900),
        ip,
      });
    })();
  } catch (error) {
    // The saved blob is written inside the transaction, but the settings in memory are not rolled back with it.
    ctx.runtime.limits = previous;
    throw error;
  }
  return result;
}

export function requestLimitApproval(ctx: AppContext, actor: SessionUser, key: LimitKey, input: { value: number | null; reason: string }, ip?: string | null): LimitApproval {
  const spec = specOf(key);
  if (!spec.security) throw badRequest(`${spec.label} needs no second approval. Change it directly.`, { code: 'no_approval_needed' });
  const reason = input.reason.trim();
  if (reason.length < 10) throw badRequest('Say why, in at least ten characters: the Vantage Administrator who approves reads it.', { fieldErrors: { reason: 'At least 10 characters.' } });
  checkValue(ctx, key, input.value);
  const saved = ctx.runtime.limits?.[key];
  if ((typeof saved === 'number' ? saved : null) === input.value) throw badRequest('That is already the limit.', { fieldErrors: { value: 'No change.' } });
  if (!approversFor(ctx, actor.id).length) throw conflict('No other Vantage Administrator holds platform settings, so nobody can approve this. A Lead Vantage Administrator gives the role to a second person first.', 'no_approver');
  expireApprovals(ctx);
  const open = ctx.db.prepare("SELECT id FROM limit_approvals WHERE setting = ? AND requested_by = ? AND status IN ('pending', 'approved')").get(key, actor.id) as { id: string } | undefined;
  if (open) throw conflict('You already have an open request to change this limit. Cancel it to ask again.', 'approval_open', { id: open.id });
  const id = newId();
  const at = new Date();
  ctx.db.prepare(`INSERT INTO limit_approvals (id, setting, value, reason, requested_by, requested_at, status, expires_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`)
    .run(id, key, input.value, reason.slice(0, 300), actor.id, at.toISOString(), new Date(at.getTime() + LIMIT_APPROVAL_HOURS * 3_600_000).toISOString());
  const row = load(ctx, id);
  audit(ctx, { actor_id: actor.id, action: 'limit_change_requested', category: 'enterprise', entity: 'limit_approval', entity_id: id, detail: `${spec.label} to ${shown(ctx, key, input.value)}: ${row.reason}`.slice(0, 900), ip });
  for (const staff of approversFor(ctx, actor.id)) {
    notify(ctx, staff, {
      kind: 'security',
      title: `${actor.first_name} ${actor.last_name} asks to change ${spec.label.toLowerCase()} to ${shown(ctx, key, input.value)}`,
      // The reason is read under Limits, never carried in a notice (ADR-0031).
      message: 'It is a security control, so a second Vantage Administrator approves first. Read the reason and answer it under Limits.',
      actionUrl: '/admin/limits',
      dedupeKey: `limit_approval:${id}:${staff}`,
    });
  }
  return row;
}

/** A second Vantage Administrator's answer: approved, or denied with a note. */
export function decideLimitApproval(ctx: AppContext, actor: SessionUser, id: string, approve: boolean, note: string | null, ip?: string | null): LimitApproval {
  const row = load(ctx, id);
  if (row.status !== 'pending') throw conflict(row.status === 'expired' ? 'That request lapsed before anyone answered it.' : 'That request has already been answered.', 'not_pending');
  if (row.requested_by === actor.id) throw forbidden('A second Vantage Administrator answers this. You cannot approve your own request.', 'self_approval');
  const text = note?.trim() || null;
  if (!approve && !text) throw badRequest('Say why it is denied: the Vantage Administrator who asked reads it.', { fieldErrors: { note: 'Required.' } });
  const changed = ctx.db.prepare("UPDATE limit_approvals SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ? AND status = 'pending'")
    .run(approve ? 'approved' : 'denied', actor.id, now(), text?.slice(0, 300) ?? null, id).changes;
  if (!changed) throw conflict('That request has already been answered.', 'not_pending');
  const after = load(ctx, id);
  const spec = specOf(after.setting);
  const what = `${spec.label.toLowerCase()} to ${shown(ctx, after.setting, after.value)}`;
  audit(ctx, {
    actor_id: actor.id, action: approve ? 'limit_change_approved' : 'limit_change_denied', category: 'enterprise', entity: 'limit_approval', entity_id: id,
    detail: `${spec.label} to ${shown(ctx, after.setting, after.value)}, asked by ${after.requested_by_name}${text ? `: ${text}` : ''}`.slice(0, 900), ip,
  });
  notify(ctx, after.requested_by, {
    kind: 'security',
    title: approve ? `${actor.first_name} ${actor.last_name} approved your request to change ${what}` : `${actor.first_name} ${actor.last_name} denied your request to change ${what}`,
    message: approve ? `Save the change from Limits before ${new Date(after.expires_at).toUTCString()}.` : 'Their note is under Limits.',
    actionUrl: '/admin/limits',
    dedupeKey: `limit_approval:${id}:decided`,
  });
  return after;
}

/** The Vantage Administrator who asked withdraws the request, answered or not, while it is unused. */
export function cancelLimitApproval(ctx: AppContext, actor: SessionUser, id: string, ip?: string | null): LimitApproval {
  const row = load(ctx, id);
  if (row.requested_by !== actor.id) throw forbidden('Only the Vantage Administrator who asked can cancel a request.', 'not_requester');
  if (row.status !== 'pending' && row.status !== 'approved') throw conflict('That request is already closed.', 'not_open');
  ctx.db.prepare("UPDATE limit_approvals SET status = 'cancelled' WHERE id = ? AND status IN ('pending', 'approved')").run(id);
  const after = load(ctx, id);
  const spec = specOf(after.setting);
  audit(ctx, { actor_id: actor.id, action: 'limit_change_cancelled', category: 'enterprise', entity: 'limit_approval', entity_id: id, detail: `${spec.label} to ${shown(ctx, after.setting, after.value)}, ${row.status === 'approved' ? `approved by ${row.decided_by_name}` : 'not yet answered'}`, ip });
  const told = row.decided_by ? [row.decided_by] : approversFor(ctx, actor.id);
  for (const staff of told) {
    notify(ctx, staff, { kind: 'security', title: `${actor.first_name} ${actor.last_name} cancelled the request to change ${spec.label.toLowerCase()}`, message: null, actionUrl: '/admin/limits' });
  }
  return after;
}
