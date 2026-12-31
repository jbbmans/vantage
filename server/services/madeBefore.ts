import type { AppContext } from '../context.ts';
import { conflict } from '../lib/errors.ts';

export type MadeTable = 'comments' | 'contacts' | 'threads' | 'thread_messages' | 'support_tickets' | 'support_messages' | 'work_items' | 'announcements' | 'personnel_responsibilities' | 'career_steps';

/** What a request sent again made the first time was taken away since: it is not brought back, and no other is made. */
export const takenAway = () => conflict('This was saved the first time and has been removed since, so nothing was added.');

/**
 * Whether a request sent again after a lost answer already made this (ADR-0026): `id` is worked out from the name it
 * was sent under (`idFor`), so what is there is what the first one made. Whoever calls answers with it as it stands, by
 * the check any reader of it passes, and writes nothing. One taken away since is refused.
 */
export function madeBefore(ctx: AppContext, table: MadeTable, id: string): boolean {
  const row = ctx.db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as { deleted_at?: string | null } | undefined;
  if (row?.deleted_at) throw takenAway();
  return Boolean(row);
}
