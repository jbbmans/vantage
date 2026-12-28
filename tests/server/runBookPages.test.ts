import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_ROOT } from '../../server/config.ts';

/** The run books send an operator to console pages by name: each names the page that holds what they are looking for. */

const read = (file: string) => readFileSync(join(PROJECT_ROOT, file), 'utf8');

test('the run books find backups, migrations and access requests on the console pages that show them', () => {
  const operations = read('docs/operations.md');
  const mcen = read('docs/deploy-mcen.md');
  const database = read('src/admin/database.tsx');
  for (const panel of ['Backups and drills', 'Schema and migrations', 'Schema upgrades']) assert.ok(database.includes(`title="${panel}"`), `the Database page has ${panel}`);

  for (const [name, text] of [['operations', operations], ['deploy-mcen', mcen]]) assert.ok(!text.includes('Operations → Backups'), `${name}: Operations has no Backups panel`);
  assert.match(mcen, /\*\*Database → Backups and drills\*\*\) says when the last one was taken/);
  const health = operations.slice(operations.indexOf('\n## Health\n'));
  const page = health.split('\n').find((line) => line.startsWith('The same page shows'))!;
  const [there, moved] = page.split('**Database → ');
  assert.doesNotMatch(there, /migration|backup/i, 'Operations is not said to list migrations or backups');
  assert.match(there, /the build .*scheduled jobs/);
  assert.match(moved, /^Schema and migrations\*\*/);
  assert.match(page, /\*\*Database → Backups and drills\*\* the last ten backups/);

  assert.ok(read('src/admin/AdminApp.tsx').includes("path: 'orgs', label: 'Unit Instances'"));
  assert.doesNotMatch(operations, /console → Organizations/, 'the console calls the section Unit Instances');

  // What an upgrade copy is for is said of the upgrade copies, not of the scheduled backups.
  const said = operations.indexOf('These copies are for undoing an upgrade');
  assert.ok(said > operations.indexOf('`VANTAGE_UPGRADE_COPIES_KEPT`') && said < operations.indexOf('### Scheduled backups'));
});

test('the Render page takes the backup before a release in the service\u2019s Shell, where one can be taken', () => {
  const render = read('docs/deploy-render.md');
  const upgrades = render.slice(render.indexOf('\n## Upgrades\n'), render.indexOf('\n## If Render goes away'));
  // Browser downloads are off unless set, and the blueprint does not set them: Backup and restore cannot take one there.
  assert.ok(!read('render.yaml').includes('VANTAGE_BROWSER_BACKUPS'));
  assert.doesNotMatch(upgrades, /Take a backup first from/);
  assert.match(upgrades, /\*\*Shell\*\*/);
  assert.match(upgrades, /`node scripts\/backup\.ts \/data\/[^`]+\.db`/, 'onto the disk: the rest of the host is lost at the next release');
  assert.match(upgrades, /Before the push, move it off the host .*unless the disk still has room for one more copy of the database/, 'the copy a start keeps before it migrates needs that room');
});
