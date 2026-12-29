import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PERMISSIONS_FILE, authorityLabel, renderPermissions } from '../../scripts/permissions-doc.ts';
import { ORG_PERMISSION_LIST, ORG_ROLES, PERMISSION_LIST, PLATFORM_PERMISSION_LIST, PLATFORM_ROLES, ROLE_TEMPLATE } from '../../shared/permissions.ts';
import { TEAM_CONSOLE_PERMISSIONS } from '../../shared/teamConsole.ts';
import { PRIVILEGED_ROUTES } from '../../server/authz/privilegedRoutes.ts';

/** The cells of the table row whose first cell starts with this text. */
const row = (doc: string, first: string) => {
  const line = doc.split('\n').find((l) => l.startsWith(`| ${first}`));
  assert.ok(line, `no row for ${first}`);
  return line.split(' | ').map((c) => c.replace(/^\| |\s\|$/g, ''));
};

test('docs/security/PERMISSIONS.md is what scripts/permissions-doc.ts draws from the code', () => {
  assert.equal(readFileSync(PERMISSIONS_FILE, 'utf8'), renderPermissions(), 'run node scripts/permissions-doc.ts --write');
});

test('it names every permission of the three tiers, every role, and every privileged route once', () => {
  const doc = renderPermissions();
  for (const p of [...PERMISSION_LIST, ...ORG_PERMISSION_LIST, ...PLATFORM_PERMISSION_LIST]) assert.ok(doc.includes(`**${p.label}** (\`${p.key}\`)`), p.key);
  for (const r of [...ROLE_TEMPLATE.map((t) => t.name), ...Object.values(ORG_ROLES).map((r) => r.label), ...Object.values(PLATFORM_ROLES).map((r) => r.label)]) {
    assert.ok(doc.includes(`| ${r} |`), r);
  }
  for (const r of PRIVILEGED_ROUTES) {
    const lines = doc.split('\n').filter((l) => l.startsWith(`| ${r.method} | \`${r.path}\` |`));
    assert.equal(lines.length, 1, `${r.method} ${r.path}`);
  }
  for (const a of new Set(PRIVILEGED_ROUTES.flatMap((r) => r.permission))) assert.doesNotThrow(() => authorityLabel(a), a);
});

test('the tables say what the server decides: full unit authority leaves out what a role must name, and no tier reaches past its own', () => {
  const doc = renderPermissions();
  const unitCols = ['Marine', 'NCO', 'Fire Team Leader', 'SNCO', 'SNCOIC', 'Unit Leader'];
  const header = row(doc, 'Permission | What it allows | Marine');
  assert.deepEqual(header.slice(2), unitCols);
  assert.deepEqual(row(doc, '**Approve own duty**').slice(2), unitCols.map(() => 'No'), 'no starting role holds it, the Unit Leader included');
  assert.deepEqual(row(doc, '**Open member records**').slice(2), ['No', 'No', 'Yes', 'Yes', 'Yes', 'Yes']);
  assert.deepEqual(row(doc, '**View unit**').slice(2), unitCols.map(() => 'Yes'));
  // The Unit Instance tier: only the Lead Unit Manager approves Vantage access, and members are the Unit Managers'.
  assert.deepEqual(row(doc, '**Approve Vantage access**').slice(2), ['Yes', 'No', 'No', 'No']);
  assert.deepEqual(row(doc, '**Members** (`org.members`)').slice(2), ['Yes', 'Yes', 'No', 'No']);
  // The platform tier: backups and Vantage staff are the Lead Vantage Administrator's alone.
  assert.deepEqual(row(doc, '**Backups and recovery**').slice(2), ['Yes', 'No', 'No', 'No']);
  assert.deepEqual(row(doc, '**Vantage staff**').slice(2), ['Yes', 'No', 'No', 'No']);
  assert.match(doc, /carries \*\*View unit\*\*, \*\*View shared records\*\* and \*\*View access log\*\* in each/);
});

test('it says who is admitted to the Team console: the billet, and every permission the check asks for, granting nothing', () => {
  const section = renderPermissions().split('\n## ').find((s) => s.startsWith('The Team console\n'));
  assert.ok(section, 'no section on the Team console');
  assert.match(section, /Fire Team Leader/);
  for (const key of TEAM_CONSOLE_PERMISSIONS) {
    assert.ok(section.includes(`**${PERMISSION_LIST.find((p) => p.key === key)!.label}**`), key);
  }
  assert.match(section, /grants nothing/);
});
