import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp } from './helpers.ts';
import { ACCESSING } from '../../shared/manual/chapters/accessing.ts';

/**
 * What a person may not enter on commercial hosting, said before they sign in, and the notice and consent banner a
 * deployment may require. Each depends on the deployment, so each surface has to say so (server/config.ts).
 */

const status = async (env: Record<string, string> = {}) => {
  const app = await startApp(env);
  try { return (await app.call('GET', '/api/auth/setup')).body as { hostingNotice: string | null; consent: unknown }; } finally { await app.close(); }
};

test('the sign-in page is told it runs on commercial hosting, and what not to enter, everywhere but on MCEN', async () => {
  const here = await status();
  assert.ok(here.hostingNotice);
  for (const words of ['commercial hosting', 'CUI', 'PII such as DoD ID or Social Security numbers', 'classified information']) assert.ok(here.hostingNotice.includes(words), words);
  assert.equal(here.consent, null, 'and no banner unless the deployment asks for one');

  const mcen = await status({ VANTAGE_DEPLOYMENT_PROFILE: 'mcen', VANTAGE_SELF_REGISTRATION: '' });
  assert.equal(mcen.hostingNotice, null);
  assert.ok(mcen.consent, 'MCEN shows the notice and consent banner');
});

test('the Security page names personal information among what not to enter on commercial hosting', () => {
  const page = readFileSync(new URL('../../src/pages/public/TrustPages.tsx', import.meta.url), 'utf8');
  const sentence = /<p>A deployment on commercial hosting.*?<\/p>/s.exec(page)?.[0];
  assert.ok(sentence);
  for (const words of ['classified information', 'Controlled Unclassified Information', 'PII such as DoD ID or Social Security numbers']) assert.ok(sentence.includes(words), `${words}: ${sentence}`);
});

test('the manual says the notice and consent banner is shown where the deployment requires it, in every step that meets it', () => {
  const opening = ACCESSING.sections.find((s) => s.id === 'sign-in-page')!.paragraphs![0];
  assert.match(opening, /^Where your deployment requires it, /);
  const meets = JSON.stringify(ACCESSING).match(/"[^"]*notice and consent banner[^"]*"/g)!;
  for (const text of meets) assert.match(text, /\bwhere your deployment\b|\bif (?:it|the notice and consent banner) is shown/i, text);
});
