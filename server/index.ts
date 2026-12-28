import { readFileSync } from 'node:fs';
import { createServer as createHttpsServer, type Server as HttpsServer } from 'node:https';
import { loadConfig } from './config.ts';
import { createApp, startSchedulers } from './app.ts';
import { openAsOnlyServer } from './start.ts';
import { VERSION } from './version.ts';
import { closeAuditSink, requireCollectorCa, resumeAuditForwarding } from './services/auditSink.ts';
import { writeLineage } from './services/recovery.ts';
import { readCrls, crlStamp } from './auth/crl.ts';
import { sweepSpools } from './lib/spool.ts';
import { provisionCommandDirectory } from './services/commandDirectory.ts';

const config = loadConfig();
// A file this start cannot do without is asked for before the database is opened, since opening it upgrades it.
requireCollectorCa(config.audit);
// A file a stopped process was drawing for download holds someone's records: what an earlier run left is removed (ADR-0057).
sweepSpools();
// Waits for another server on this database to stop, and is refused if it does not.
const { ctx, lease } = await openAsOnlyServer(config);
// An ambiguous directory or a rolled-back change must not take the site offline.
try {
  const result = provisionCommandDirectory(ctx);
  if (result) console.log(`Command directory: ${result}`);
} catch {
  console.error('Command directory: setup rolled back. Check the existing Unit Instances.');
}
const app = createApp(ctx);
const stopSchedulers = startSchedulers(ctx);
// Audit records the last process wrote and never got to the collector go first.
resumeAuditForwarding(ctx);

const banner = (scheme: string, extra = '') =>
  `Vantage v${VERSION} listening on ${scheme}://0.0.0.0:${config.port} (${config.production ? 'production' : 'development'}) profile=${config.deployment.profile} topology=${config.deployment.topology} db=${config.databasePath}${extra}`;

if (config.production && config.deployment.inferred) {
  console.warn('VANTAGE_DEPLOYMENT_PROFILE is not set, so this production start runs as legacy-public, the pre-MCEN public site. Set it to mcen for an MCEN deployment, or to legacy-public to keep this one and silence this warning. See docs/deploy-mcen.md.');
}

const tlsOptions = () => ({
  cert: readFileSync(requireEnv('CAC_TLS_CERT')),
  key: readFileSync(requireEnv('CAC_TLS_KEY')),
  ca: readFileSync(config.cac.caBundlePath),
  ...(config.cac.revocation === 'crl' ? { crl: readCrls(config.cac.crlDir) } : {}),
  requestCert: true,
  rejectUnauthorized: false,
});

const server = config.cac.mode === 'direct'
  ? createHttpsServer(tlsOptions(), app)
    .listen(config.port, '0.0.0.0', () => console.log(banner('https', ` cac=direct revocation=${config.cac.revocation}`)))
  : app.listen(config.port, '0.0.0.0', () => console.log(banner('http', config.cac.mode === 'proxy' ? ' cac=proxy' : '')));

if (config.cac.mode === 'direct' && config.cac.revocation === 'off') {
  console.warn('CAC_REVOCATION=off: cards are accepted without checking whether they were revoked.');
}
if (config.cac.mode === 'direct' && config.cac.revocation === 'crl') {
  // CRLs are refreshed by a job outside Vantage. Pick up new ones without a restart; keep the old ones if a refresh is unreadable.
  let stamp = crlStamp(config.cac.crlDir);
  const reload = setInterval(() => {
    try {
      const next = crlStamp(config.cac.crlDir);
      if (next === stamp) return;
      (server as HttpsServer).setSecureContext(tlsOptions());
      stamp = next;
      console.log(`${new Date().toISOString()} CAC revocation lists reloaded from ${config.cac.crlDir}`);
    } catch (e) { console.warn(`CAC revocation lists not reloaded: ${(e as Error).message}`); }
  }, 10 * 60_000);
  reload.unref();
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`CAC_MODE=direct needs ${name} pointing at this server's own TLS certificate and key.`);
  return value;
}

const shutdown = (signal: string) => () => {
  console.log(`${signal} received, shutting down.`);
  stopSchedulers();
  // The lineage notes the last entry written, so a restore from any backup older than this stop is told apart (ADR-0014).
  server.close(() => { closeAuditSink(ctx); try { writeLineage(ctx); } catch {} lease.release(); try { ctx.db.close(); } catch {} process.exit(0); });
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on('SIGTERM', shutdown('SIGTERM'));
process.on('SIGINT', shutdown('SIGINT'));
