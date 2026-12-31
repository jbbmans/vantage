import type { AppContext, SessionUser } from '../context.ts';
import { badRequest, notFound } from '../lib/errors.ts';
import { now } from '../lib/ids.ts';
import { audit } from './audit.ts';
import { getOrg } from './organizations.ts';
import { recordChanges } from './settingHistory.ts';
import { WELCOME_MESSAGE_MAX, WELCOME_MESSAGE_SENT_MAX, messageProblem, tidyMessage } from '../../shared/messages.ts';
import type { WelcomeMessage } from '../../shared/api/orgs.ts';

/**
 * What a Unit Instance says to its members on Today, until a Unit Manager changes it: where to start, who to ask. Plain
 * text, kept as `tidyMessage` answers it. It is the Unit Instance's own, so it is read by its members and in its console,
 * and never listed to Vantage staff with the Unit Instance's name and settings. Each change is in the Unit Instance's
 * setting history as `welcomeMessage`, so it is drafted, published and put back like any other setting (ADR-0074,
 * ADR-0075); the trail names the change, not the words.
 */

/** The Unit Instance's welcome message, or '' for none. */
export function welcomeMessageOf(ctx: AppContext, orgId: string): string {
  const row = ctx.db.prepare('SELECT message FROM welcome_messages WHERE org_id = ?').get(orgId) as { message: string } | undefined;
  return row?.message ?? '';
}

/** Refuses a welcome message the Unit Instance may not keep, as a typed one is refused, and answers it as it would be kept. */
export function checkWelcomeMessage(value: unknown): string {
  if (typeof value !== 'string') throw badRequest('A welcome message is text.', { fieldErrors: { message: 'Text.' } });
  // A setting's draft takes any value, so the length is read here first: far more than the limit is refused as it
  // arrived, as the direct route refuses it, and nothing that long is tidied.
  const message = value.length > WELCOME_MESSAGE_SENT_MAX ? value : tidyMessage(value);
  const problem = messageProblem(message, WELCOME_MESSAGE_MAX);
  if (problem) throw badRequest(`The welcome message cannot be kept: ${problem.charAt(0).toLowerCase()}${problem.slice(1)}`, { fieldErrors: { message: problem } });
  return message;
}

/** Puts a welcome message in force, or none for a blank one, with its history and its audit entry. Answers it as kept. */
export function setWelcomeMessage(ctx: AppContext, actor: Pick<SessionUser, 'id'>, orgId: string, value: unknown, ip?: string): string {
  if (!getOrg(ctx, orgId)) throw notFound('No such Unit Instance.');
  const message = checkWelcomeMessage(value);
  const before = welcomeMessageOf(ctx, orgId);
  if (message === before) return message;
  ctx.db.transaction(() => {
    if (message) {
      ctx.db.prepare(`INSERT INTO welcome_messages (org_id, message, updated_by, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (org_id) DO UPDATE SET message = excluded.message, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).run(orgId, message, actor.id, now());
    } else {
      ctx.db.prepare('DELETE FROM welcome_messages WHERE org_id = ?').run(orgId);
    }
    recordChanges(ctx, { scope: 'org', orgId, actorId: actor.id }, ['welcomeMessage'], { welcomeMessage: before }, { welcomeMessage: message });
    audit(ctx, {
      actor_id: actor.id, action: 'welcome_message_updated', entity: 'organization', entity_id: orgId, org_id: orgId,
      detail: message ? `welcome message ${before ? 'changed' : 'set'} (${message.length} characters)` : 'welcome message removed', ip,
    });
  })();
  return message;
}

/** The welcome messages of the active Unit Instances a person is a member of, by name. */
export function myWelcomeMessages(ctx: AppContext, userId: string): WelcomeMessage[] {
  return ctx.db.prepare(`SELECT w.org_id AS orgId, o.name AS orgName, w.message, w.updated_at AS updatedAt
      FROM welcome_messages w JOIN organizations o ON o.id = w.org_id
     WHERE o.status = 'active' AND w.org_id IN (SELECT u.org_id FROM unit_members m JOIN units u ON u.id = m.unit_id WHERE m.user_id = ? AND u.active = 1)
     ORDER BY o.name`).all(userId) as WelcomeMessage[];
}
