import type { AppContext } from '../context.ts';
import { sha256 } from '../lib/crypto.ts';
import { newId, now, randomToken } from '../lib/ids.ts';

export type TokenKind = 'reset' | 'invite' | 'login_mfa' | 'email_change';

export function issueToken(ctx: AppContext, kind: TokenKind, { userId = null, email = null, payload = {}, ttlMinutes, createdBy = null }: { userId?: string | null; email?: string | null; payload?: Record<string, unknown>; ttlMinutes: number; createdBy?: string | null }) {
  const token = randomToken(32);
  const id = newId();
  const expiresAt = new Date(Date.now() + ttlMinutes * 60_000).toISOString();
  ctx.db.prepare(
    `INSERT INTO tokens (id, kind, token_hash, user_id, email, payload, expires_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, kind, sha256(`${kind}:${token}`), userId, email, JSON.stringify(payload), expiresAt, createdBy, now());
  return { id, token, expiresAt };
}

export interface TokenRow { id: string; kind: TokenKind; user_id: string | null; email: string | null; payload: Record<string, unknown>; expires_at: string; created_by: string | null }

export function peekToken(ctx: AppContext, kind: TokenKind, token: string): TokenRow | null {
  const row = ctx.db.prepare('SELECT * FROM tokens WHERE kind = ? AND token_hash = ? AND used_at IS NULL').get(kind, sha256(`${kind}:${String(token || '')}`)) as (Omit<TokenRow, 'payload'> & { payload: string }) | undefined;
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) return null;
  return { ...row, payload: JSON.parse(row.payload || '{}') };
}

export function consumeToken(ctx: AppContext, kind: TokenKind, token: string): TokenRow | null {
  return ctx.db.transaction(() => {
    const row = peekToken(ctx, kind, token);
    if (!row) return null;
    const changed = ctx.db.prepare('UPDATE tokens SET used_at = ? WHERE id = ? AND used_at IS NULL').run(now(), row.id).changes;
    return changed ? row : null;
  }).immediate();
}

/**
 * Ends one link by its own id: it opens nothing from now on. An accepted link has a used_at too, so what the link
 * carries is marked `revoked`, and a list of links can say which of them nobody accepted.
 */
export function endToken(ctx: AppContext, id: string) {
  const row = ctx.db.prepare('SELECT payload FROM tokens WHERE id = ? AND used_at IS NULL').get(id) as { payload: string | null } | undefined;
  if (!row) return;
  const payload = JSON.stringify({ ...(JSON.parse(row.payload || '{}') as Record<string, unknown>), revoked: true });
  ctx.db.prepare('UPDATE tokens SET used_at = ?, payload = ? WHERE id = ? AND used_at IS NULL').run(now(), payload, id);
}

export function revokeTokens(ctx: AppContext, kind: TokenKind, userId: string) {
  ctx.db.prepare('UPDATE tokens SET used_at = ? WHERE kind = ? AND user_id = ? AND used_at IS NULL').run(now(), kind, userId);
}
