import { readFileSync } from 'node:fs';
import { createServer as createHttpsServer, type Server as HttpsServer } from 'node:https';
import { createSecureContext } from 'node:tls';
import { loadConfig, unusedOidcClient } from './config.ts';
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

// What direct mode serves with, read fresh each time so that a reload picks up new files.
const tlsOptions = () => ({
  cert: fromSetting('CAC_TLS_CERT', () => readFileSync(requireEnv('CAC_TLS_CERT'))),
  key: fromSetting('CAC_TLS_KEY', () => readFileSync(requireEnv('CAC_TLS_KEY'))),
  ca: fromSetting('CAC_CA_BUNDLE', () => readFileSync(config.cac.caBundlePath)),
  ...(config.cac.revocation === 'crl' ? { crl: fromSetting('CAC_CRL_DIR', () => readCrls(config.cac.crlDir)) } : {}),
  requestCert: true,
  rejectUnauthorized: false,
});
// Built as well as read, so a key that is not the certificate's stops the start here too.
if (config.cac.mode === 'direct') {
  const options = tlsOptions();
  try { createSecureContext(options); } catch (e) {
    throw new Error(`CAC_MODE=direct cannot serve with the files in CAC_TLS_CERT, CAC_TLS_KEY, CAC_CA_BUNDLE and CAC_CRL_DIR: ${(e as Error).message}`, { cause: e });
  }
}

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
const unusedClient = unusedOidcClient(config.oidc);
if (unusedClient) console.warn(unusedClient);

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

/** An unreadable file is reported by the setting that names it, since the file's own error gives only its path. */
function fromSetting<T>(name: string, read: () => T): T {
  try { return read(); } catch (e) {
    const { message } = e as Error;
    throw message.includes(name) ? e : new Error(`${name} could not be read: ${message}`, { cause: e });
  }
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
