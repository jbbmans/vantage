// One disposable, self-contained comparison process. Normal accounts/MCEN hosts run server/index.ts directly.
import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const env = process.env;
const hosted = env.RENDER === 'true';
const host = env.RENDER_EXTERNAL_HOSTNAME;
if (env.VANTAGE_EVALUATION !== '1' || env.VANTAGE_DEPLOYMENT_PROFILE === 'mcen' ||
    env.VANTAGE_ACCESS_MODE === 'accounts' || env.VANTAGE_TEST) throw new Error('Dedicated evaluation process only.');
if (hosted && (!host || !/^[a-z0-9-]+\.onrender\.com$/.test(host))) throw new Error('Missing evaluation host.');
if (!hosted && env.VANTAGE_LOCAL_EVAL !== '1') throw new Error('Explicit opt-in required for local evaluation.');
const url = hosted ? 'https://' + host : 'http://localhost:' + (env.PORT || '8787');
const directory = mkdtempSync(join(tmpdir(), 'vantage-eval-'));
for (const key of Object.keys(env)) {
  if (/^(VANTAGE_|CAC_|SMTP_|DATABASE_URL)/.test(key)) delete env[key];
}
Object.assign(env, {
  NODE_ENV: 'development', VANTAGE_EVALUATION: '1', VANTAGE_DEPLOYMENT_PROFILE: 'development',
  VANTAGE_ACCESS_MODE: 'demo', VANTAGE_SITE_URL: url, VANTAGE_APP_URL: url,
  VANTAGE_DB: join(directory, 'evaluation.db'), VANTAGE_DEMO_TTL_HOURS: '4', VANTAGE_DEMO_MAX_WORKSPACES: '50',
  VANTAGE_EMAIL_PROVIDER: 'none', VANTAGE_MARADMIN_ENABLED: 'false', VANTAGE_AI_ENABLED: 'false',
  VANTAGE_SECRET: randomBytes(48).toString('hex'), VANTAGE_SETUP_TOKEN: randomBytes(32).toString('hex'),
  TRUST_PROXY: hosted ? '1' : 'false',
});
await import('../server/index.ts');
