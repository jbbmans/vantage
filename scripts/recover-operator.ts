import { loadConfig } from '../server/config.ts';
import { createContext } from '../server/app.ts';
import { hashPassword } from '../server/lib/crypto.ts';
import { invalidateUserSessions } from '../server/auth/sessions.ts';
import { audit } from '../server/services/audit.ts';
import { randomBytes } from 'node:crypto';

/**
 * Break glass: when no Lead Vantage Administrator can sign in, somebody with a shell on the server makes one again. It is
 * the one credential change outside the two-person rule for accounts with authority (ADR-0013), because there may be
 * nobody left to approve; holding the server is the control. It runs only with VANTAGE_RECOVERY=1 for that invocation,
 * and writes operator_recovery into the audit trail, which is forwarded off the host like every entry.
 */

if (process.env.VANTAGE_RECOVERY !== '1') { console.error('Refusing: set VANTAGE_RECOVERY=1 for this one invocation.'); process.exit(1); }
const username = String(process.argv[2] || '').toLowerCase();
if (!username) { console.error('Usage: VANTAGE_RECOVERY=1 node scripts/recover-operator.ts <username>'); process.exit(1); }
const ctx = createContext(loadConfig());
const user = ctx.db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(username) as { id: string } | undefined;
if (!user) { console.error(`No account named ${username}.`); process.exit(1); }
const password = `${randomBytes(6).toString('hex')}-${randomBytes(6).toString('hex')}-${randomBytes(3).toString('hex')}`;
const hash = await hashPassword(password);
ctx.db.prepare('UPDATE users SET active = 1, password_hash = ?, must_change_password = 1, totp_enabled = 0, totp_secret = NULL, totp_pending = NULL, totp_last_step = NULL, updated_at = ? WHERE id = ?').run(hash, new Date().toISOString(), user.id);
ctx.db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(user.id);
// A Lead Vantage Administrator of the service (ADR-0006, ADR-0010); it confers nothing inside any Unit Instance.
ctx.db.prepare("INSERT OR IGNORE INTO platform_roles (user_id, role, granted_by, created_at) VALUES (?, 'owner', NULL, ?)").run(user.id, new Date().toISOString());
invalidateUserSessions(ctx, user.id);
audit(ctx, { actor_id: user.id, action: 'operator_recovery', entity: 'user', entity_id: user.id, subject_id: user.id, detail: 'shell recovery' });
console.log(`Lead Vantage Administrator ${username} recovered. Temporary password (change at first sign-in):\n${password}`);
ctx.db.close();
