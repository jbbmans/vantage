import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * A setting that can never work stops the server's own start before it opens the database. Opening it upgrades it, and
 * the build before this one refuses an upgraded database, so a start stopped later leaves nothing to go back to.
 */

const ROOT = join(import.meta.dirname, '..', '..');
const CARDS = join(ROOT, 'tests', 'fixtures', 'cac-crl');

/** What `node server/index.ts` does with these settings, a database that does not exist yet and a directory of its own. */
async function start(name: string, dir: string, port: number, env: Record<string, string>) {
  const home = join(dir, String(port));
  mkdirSync(home);
  const db = join(home, 'vantage.db');
  const { code, output } = await new Promise<{ code: number | null; output: string }>((resolve) => {
    // A start that is not refused would serve until it is stopped, so it is stopped.
    const child = execFile(process.execPath, ['server/index.ts'], {
      cwd: ROOT, timeout: 30_000, killSignal: 'SIGKILL',
      env: {
        PATH: process.env.PATH, HOME: home, TMPDIR: home, NODE_ENV: 'test', VANTAGE_TEST: '1', PORT: String(port), VANTAGE_DB: db,
        VANTAGE_SECRET: 'test-secret-test-secret-test-secret-1234', VANTAGE_MARADMIN_ENABLED: 'false', VANTAGE_EMAIL_PROVIDER: 'memory', ...env,
      },
    }, (_error, stdout, stderr) => resolve({ code: child.exitCode, output: `${stdout}${stderr}` }));
    child.stdout?.on('data', (chunk) => { if (String(chunk).includes('listening on')) child.kill('SIGKILL'); });
  });
  return { name, code, output, opened: existsSync(db) };
}

test('a start whose files cannot be read is refused by the name of the setting, before the database is opened', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vantage-start-order-'));
  try {
    const direct = { CAC_MODE: 'direct', CAC_TLS_CERT: join(CARDS, 'server.pem'), CAC_TLS_KEY: join(CARDS, 'server.key'), CAC_CA_BUNDLE: join(CARDS, 'ca.pem'), CAC_CRL_DIR: join(CARDS, 'crls') };
    const cases: Array<{ setting: string; env: Record<string, string> }> = [
      // A scheme reads the same in capitals, and the collector is still one that is checked against the file.
      { setting: 'VANTAGE_AUDIT_SYSLOG_CA', env: { VANTAGE_AUDIT_SYSLOG: 'TLS://127.0.0.1:6514', VANTAGE_AUDIT_SYSLOG_CA: join(dir, 'no-such-ca.pem') } },
      // The four a direct-mode server reads for itself: its certificate, its key, the issuing CAs and their lists.
      { setting: 'CAC_TLS_CERT', env: { ...direct, CAC_TLS_CERT: '' } },
      { setting: 'CAC_TLS_KEY', env: { ...direct, CAC_TLS_KEY: join(dir, 'no-such.key') } },
      { setting: 'CAC_TLS_KEY', env: { ...direct, CAC_TLS_KEY: join(CARDS, 'good.key') } },
      { setting: 'CAC_CA_BUNDLE', env: { ...direct, CAC_CA_BUNDLE: join(dir, 'no-such-bundle.pem') } },
      { setting: 'CAC_CRL_DIR', env: { ...direct, CAC_CRL_DIR: join(dir, 'no-such-lists') } },
    ];
    const starts = await Promise.all(cases.map((c, i) => start(c.setting, dir, 18_890 + i, c.env)));
    for (const s of starts) {
      assert.equal(s.opened, false, `${s.name}: the database was opened before the start was refused`);
      assert.ok(s.code, `${s.name}: the start ends in an error (${s.code})\n${s.output}`);
      assert.match(s.output, new RegExp(`Error: .*${s.name}`), `${s.name} is named`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
