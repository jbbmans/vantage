import { loadConfig } from '../server/config.ts';
import { createContext } from '../server/app.ts';
import { recoverOperator, RecoveryRefused } from '../server/services/breakGlass.ts';

/**
 * Break glass: when no Lead Vantage Administrator can sign in, somebody with a shell on the server makes one again
 * (server/services/breakGlass.ts). It runs only with VANTAGE_RECOVERY=1 for that invocation, and writes
 * operator_recovery into the audit trail, which is forwarded off the host like every entry.
 */

if (process.env.VANTAGE_RECOVERY !== '1') { console.error('Refusing: set VANTAGE_RECOVERY=1 for this one invocation.'); process.exit(1); }
const args = process.argv.slice(2);
const option = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] ?? '' : null; };
const username = String(args.find((a, i) => !a.startsWith('--') && !['--edipi', '--email'].includes(args[i - 1] ?? '')) || '').toLowerCase();
if (!username) { console.error('Usage: VANTAGE_RECOVERY=1 node scripts/recover-operator.ts <username> [--edipi <ten digits>] [--email <address>]'); process.exit(1); }
const ctx = createContext(loadConfig());
try {
  const recovery = await recoverOperator(ctx, username, { edipi: option('--edipi'), email: option('--email') });
  console.log(recovery.password ? `${recovery.message}\n${recovery.password}` : recovery.message);
} catch (error) {
  if (!(error instanceof RecoveryRefused)) throw error;
  console.error(error.message);
  process.exitCode = 1;
} finally { ctx.db.close(); }
