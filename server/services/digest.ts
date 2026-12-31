import { zonedDay } from '../lib/clock.ts';
import { withGoalProgress } from './records.ts';
import type { AppContext } from '../context.ts';
import type { GoalProgress } from '../../shared/types.ts';
import { digestMessage } from './mailMessages.ts';
import { DEFAULT_REPORT_MARKING } from '../../shared/reportMarking.ts';
import { audit } from './audit.ts';
import { formatDollars, goalFigure, goalNumber } from '../../shared/metrics.ts';
import { isSummable } from '../../shared/constants.ts';
import { hasOutcome } from '../../shared/outcome.ts';
import { now } from '../lib/ids.ts';
import { zoneOf } from '../lib/zone.ts';
import { periodClause } from './timeframes.ts';
import { orgOfUnit, scopeFor } from '../authz/scope.ts';
import { waitingOnYou } from './comments.ts';
import { orgModules } from './modules.ts';
import { modulesOffFor } from '../../shared/modules.ts';
import { unreadCount } from './notifications.ts';
import { maradminDigest } from './maradmins.ts';

interface DigestUser { id: string; email: string | null; first_name: string; last_name: string; prefs: string; digest_last_sent_at: string | null; timezone?: string | null }

interface DigestGoal { [key: string]: unknown; title: string; period_end: string; direction: string | null; metric_id: string | null; unit_label: string | null; target_value: number | null }
type GoalLine = DigestGoal & { progress: GoalProgress };

const clocks = new Map<string, Intl.DateTimeFormat>();

/** Local weekday (0 = Sunday) and hour in the instance timezone. */
export function localClock(timezone: string, at = new Date()) {
  let clock = clocks.get(timezone);
  if (!clock) clocks.set(timezone, clock = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }));
  const parts = clock.formatToParts(at);
  const weekdayName = parts.find((p) => p.type === 'weekday')?.value || 'Mon';
  const hour = Number(parts.find((p) => p.type === 'hour')?.value || 0) % 24;
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(weekdayName);
  return { weekday: weekday < 0 ? 1 : weekday, hour };
}

/**
 * Where a goal stands, beside its name: "(31 of 40 ULOs)". A number to bring down says where it is and where it should be,
 * because no bar or percentage stands beside it here, as on its card, to say that "100 of 50" is where it starts.
 */
function standing(g: GoalLine): string {
  const { current, met } = g.progress;
  if (g.direction === 'completion') return met ? ' (done)' : ' (not done yet)';
  if (g.target_value == null) return '';
  const target = Number(g.target_value);
  if (g.direction !== 'decrease') return ` (${goalNumber(g, current)} of ${goalFigure(g, target)})`;
  return ` (${goalFigure(g, current)} now, ${met ? 'within the target of' : 'to bring down to'} ${goalNumber(g, target)})`;
}

export function composeDigest(ctx: AppContext, user: DigestUser, at = new Date()) {
  const db = ctx.db;
  const zone = zoneOf(ctx, user);
  const since = zonedDay(zone, -7, at);
  const todayIso = zonedDay(zone, 0, at);
  const soon = zonedDay(zone, 14, at);
  // The week's work, up to the reader's today: an entry still going is in it (ADR-0018), one only planned or dated ahead is not.
  const week = periodClause('activities', 'activities', since, todayIso);
  const acts = db.prepare(`SELECT title, dollar_amount, dollar_type, result FROM activities WHERE user_id = ? AND deleted_at IS NULL AND status <> 'planned' AND ${week.sql} ORDER BY date DESC`).all(user.id, ...week.params) as Array<{ title: string; dollar_amount: number | null; dollar_type: string | null; result: string | null }>;
  const dollars = acts.reduce((n, a) => n + (isSummable(a.dollar_type, ctx.runtime.metrics) ? Number(a.dollar_amount) || 0 : 0), 0);
  const noOutcome = acts.filter((a) => !hasOutcome(a.result)).length;
  const openTasks = `FROM tasks WHERE (user_id = ? OR assignee_id = ?) AND status <> 'completed' AND deleted_at IS NULL`;
  const overdue = db.prepare(`SELECT title, due_date ${openTasks} AND due_date < ? ORDER BY due_date LIMIT 5`).all(user.id, user.id, todayIso) as Array<{ title: string; due_date: string }>;
  const dueSoon = db.prepare(`SELECT title, due_date ${openTasks} AND due_date >= ? AND due_date <= ? ORDER BY due_date LIMIT 5`).all(user.id, user.id, todayIso, soon) as Array<{ title: string; due_date: string }>;
  // Only five of each are listed; the subject and figures count them all.
  const overdueCount = (db.prepare(`SELECT COUNT(*) AS n ${openTasks} AND due_date < ?`).get(user.id, user.id, todayIso) as { n: number }).n;
  const dueSoonCount = (db.prepare(`SELECT COUNT(*) AS n ${openTasks} AND due_date >= ? AND due_date <= ?`).get(user.id, user.id, todayIso, soon) as { n: number }).n;
  const goals = withGoalProgress(ctx, db.prepare(`SELECT * FROM goals WHERE (user_id = ? OR assignee_id = ?) AND status = 'active' AND deleted_at IS NULL AND period_end >= ? AND period_end <= ? ORDER BY period_end LIMIT 5`).all(user.id, user.id, todayIso, soon) as DigestGoal[]) as GoalLine[];
  // MARADMINs as they bear on this reader (ADR-0068): the dates ahead in the ones they saved, and the week's, those that name them apart.
  const maradmins = maradminDigest(ctx, user.id, { since: new Date(at.getTime() - 7 * 86_400_000).toISOString(), today: todayIso, soon });
  const followUps = db.prepare(`SELECT c.follow_up_date, u.first_name, u.last_name FROM counselings c JOIN users u ON u.id = c.user_id WHERE c.counselor_id = ? AND c.deleted_at IS NULL AND c.stage = 'final' AND c.follow_up_date >= ? AND c.follow_up_date <= ? ORDER BY c.follow_up_date LIMIT 5`).all(user.id, todayIso, soon) as Array<{ follow_up_date: string; first_name: string; last_name: string }>;

  // What waits on them in Vantage, counted the way the app counts it: requests they can still answer, notices about what
  // they can still open (ADR-0031). Counts only: a digest carries nobody's words.
  const scope = scopeFor(ctx, { id: user.id });
  const waiting = waitingOnYou(ctx, user, scope);
  const unread = unreadCount(ctx, user, scope);
  // What the reader's own Unit Instance leaves out, as the menu and Today read it: the digest reminds nobody of a page
  // that says it is not offered (ADR-0079).
  const homeOrg = scope.primaryUnitId ? orgOfUnit(ctx, scope.primaryUnitId) : null;
  const off = modulesOffFor(homeOrg ? orgModules(ctx, homeOrg) : null, ctx.runtime.modulesOff);

  const sections: Array<{ heading: string; lines: string[] }> = [];
  if (waiting.count || unread) {
    const many = waiting.count !== 1 || waiting.more;
    sections.push({ heading: 'Waiting in Vantage', lines: [
      ...(waiting.count ? [`${waiting.count}${waiting.more ? ' or more' : ''} ${many ? 'questions and reviews are' : 'question or review is'} waiting on you`] : []),
      ...(unread ? [`${unread} unread ${unread === 1 ? 'notice' : 'notices'}`] : []),
    ] });
  }
  // The totals lead the message as figures; this section is what is behind them.
  sections.push({ heading: 'Last 7 days', lines: [
    ...(noOutcome ? [`${noOutcome} recent ${noOutcome === 1 ? 'entry is' : 'entries are'} missing an outcome`] : []),
    ...acts.slice(0, 3).map((a) => a.title),
  ] });
  if (overdue.length || dueSoon.length) sections.push({ heading: 'Tasks', lines: [...overdue.map((t) => `Overdue: ${t.title} (due ${t.due_date})`), ...dueSoon.map((t) => `Due ${t.due_date}: ${t.title}`)] });
  if (goals.length && !off.includes('goals')) sections.push({ heading: 'Goals closing soon', lines: goals.map((g) => `${g.title} closes ${g.period_end}${standing(g)}`) });
  if (followUps.length && !off.includes('counseling')) sections.push({ heading: 'Counseling follow-ups', lines: followUps.map((f) => `${f.first_name} ${f.last_name} on ${f.follow_up_date}`) });
  if (maradmins.dates.length) sections.push({ heading: 'Dates in MARADMINs you saved', lines: maradmins.dates });
  if (maradmins.named.length) sections.push({ heading: 'MARADMINs that name you', lines: maradmins.named });
  if (maradmins.rest.length) sections.push({ heading: maradmins.named.length ? 'Other new MARADMINs' : 'New MARADMINs', lines: maradmins.rest });

  const content = digestMessage({
    firstName: user.first_name, logged: acts.length, impact: dollars ? formatDollars(dollars) : null, overdue: overdueCount, dueSoon: dueSoonCount,
    sections, appUrl: ctx.config.urls.app, marking: ctx.runtime.reportMarking || DEFAULT_REPORT_MARKING, origin: ctx.config.urls.app,
  });
  return { ...content, stats: { activities: acts.length, overdue: overdueCount } };
}

/** One person's digest, now. `actorId` names them when they asked for it themselves; the weekly run sends as the service. */
export async function sendDigest(ctx: AppContext, user: DigestUser, actorId: string | null = null) {
  if (!user.email) return { ok: false, error: 'No email on file.' };
  const digest = composeDigest(ctx, user);
  // The weekly run alone sets the stamp it reads: one a person asked for is not that week's digest. It is set before the
  // mail goes: a database that takes no writes then sends nothing, and a mail whose log row or entry cannot be written
  // afterwards is not sent again at the next tick. Where the send itself throws, the mail may have gone, so it stays.
  const stamp = (at: string | null) => { if (!actorId) ctx.db.prepare('UPDATE users SET digest_last_sent_at = ? WHERE id = ?').run(at, user.id); };
  stamp(now());
  const result = await ctx.mailer.send({ to: user.email, subject: digest.subject, text: digest.text, html: digest.html, kind: 'digest', userId: user.id, actorId });
  if (result.ok) audit(ctx, { actor_id: null, action: 'digest_sent', entity: 'user', entity_id: user.id, subject_id: user.id });
  else stamp(user.digest_last_sent_at);
  return result;
}

/** A run in which a digest could not be made, sent or recorded. `sent` is how many went all the same. */
export class DigestsFailed extends Error {
  sent: number;
  constructor(failures: unknown[], due: number, sent: number) {
    const [first] = failures;
    const said = first instanceof Error ? first.message : String(first);
    super(failures.length > 1 ? `${failures.length} of ${due} digests could not be sent. The first: ${said}` : said, { cause: first });
    this.sent = sent;
  }
}

export async function runDigestTick(ctx: AppContext, at = new Date()) {
  if (!ctx.mailer.enabled) return { sent: 0, skipped: 'email disabled' };
  const users = ctx.db.prepare(`SELECT id, email, first_name, last_name, prefs, digest_last_sent_at, timezone FROM users WHERE active = 1 AND email IS NOT NULL`).all() as DigestUser[];
  let due = 0;
  let sent = 0;
  const failures: unknown[] = [];
  for (const user of users) {
    let prefs: { digest?: { enabled: boolean; weekday: number; hour: number } } = {};
    try { prefs = JSON.parse(user.prefs || '{}'); } catch {}
    const d = prefs.digest;
    // The hour a person chose is an hour on their own clock.
    const clock = localClock(zoneOf(ctx, user), at);
    if (!d?.enabled || d.weekday !== clock.weekday || d.hour !== clock.hour) continue;
    if (user.digest_last_sent_at && at.getTime() - new Date(user.digest_last_sent_at).getTime() < 6 * 86_400_000) continue;
    // An address the mailer refuses stays refused, and the tick runs four times in the hour: one refusal a week is
    // logged and audited, not four. Its stamp is put back, so nothing says that it was sent.
    if (user.email && ctx.mailer.refusal(user.email) && ctx.db.prepare("SELECT 1 FROM email_log WHERE user_id = ? AND kind = 'digest' AND status = 'refused' AND created_at > ?")
      .get(user.id, new Date(at.getTime() - 6 * 86_400_000).toISOString())) continue;
    // One that cannot be made or recorded holds up nobody after it. The job says that it failed once everyone was read.
    due += 1;
    try { if ((await sendDigest(ctx, user)).ok) sent += 1; } catch (error) { failures.push(error); }
  }
  if (failures.length) throw new DigestsFailed(failures, due, sent);
  return { sent };
}
