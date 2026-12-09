import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_ROOT } from '../../server/config.ts';

// register: c34-stale-asvs-claims. The self-assessment says what the repository does, and no more.

const read = (path: string) => readFileSync(join(PROJECT_ROOT, path), 'utf8');
const row = (doc: string, id: string) => doc.split('\n').find((l) => l.startsWith(`| ${id}`)) ?? '';

test('the ASVS self-assessment matches what the build and the audit forwarder really do', () => {
  const asvs = read('docs/security/ASVS.md');
  const ci = read('.github/workflows/ci.yml');
  const sink = read('server/services/auditSink.ts');

  // V15.1: CI builds a CycloneDX SBOM, so the assessment may not say there is none.
  assert.match(ci, /npm sbom --sbom-format cyclonedx/);
  assert.doesNotMatch(asvs, /No SBOM yet/);
  assert.match(row(asvs, 'V15.1'), /CycloneDX SBOM/);

  // V15.2: the claim is the gate CI runs, not "no known vulnerabilities".
  for (const command of ['npm audit --omit=dev --audit-level=high', 'npm audit --audit-level=critical']) {
    assert.ok(ci.includes(command), `ci.yml runs ${command}`);
    assert.ok(row(asvs, 'V15.2').includes(command), `V15.2 names ${command}`);
  }
  assert.doesNotMatch(row(asvs, 'V15.2'), /no known vulnerabilities/);
  assert.match(row(asvs, 'V15.2'), /moderate or low advisory does not fail/);

  // V16.5.2: "Met" rests on the durable cursor, and the row says what is still not guaranteed.
  assert.match(sink, /FORWARD_CURSOR_KEY/);
  const outage = row(asvs, 'V16.5.2');
  assert.match(outage, /saved cursor/);
  assert.match(outage, /at least once/);
  assert.doesNotMatch(outage, /\| None \|\s*$/, 'the remaining gap is stated');
});
