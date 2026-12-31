import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_ROOT, loadConfig } from '../../server/config.ts';
import { SERVICE_ARCHIVE_MAX_MB } from '../../shared/dataTransfer.ts';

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

  // Whether the trail verifies is on the Overview, in its Audit chain panel.
  assert.ok(read('src/admin/home.tsx').includes('<Panel title="Audit chain"'));
  for (const [name, text] of [['operations', operations], ['deploy-mcen', mcen]]) {
    assert.doesNotMatch(text, /Audit integrity/, `${name}: no page or panel is called that`);
    assert.match(text.replace(/\s+/g, ' '), /look at \*\*Overview → Audit chain\*\*/, name);
  }
  // And so says a backup whose copy does not verify: that line is all an operator has at the time. Starting over names the
  // check of the copy instead, since the console shows the new database's trail from then on, and that one is sound.
  const pages = 'see Overview → Audit chain in the Vantage Administrator console';
  for (const script of ['backup', 'start-over']) assert.doesNotMatch(read(`scripts/${script}.ts`), /Audit integrity/, `${script}: no page or panel is called that`);
  assert.ok(read('scripts/backup.ts').includes(pages));
  assert.ok(!read('scripts/start-over.ts').includes(pages));
  assert.ok(read('scripts/start-over.ts').includes('Look into it with node scripts/backup.ts --verify "${backup}"'));

  // What an upgrade copy is for is said of the upgrade copies, not of the scheduled backups.
  const said = operations.indexOf('These copies are for undoing an upgrade');
  assert.ok(said > operations.indexOf('`VANTAGE_UPGRADE_COPIES_KEPT`') && said < operations.indexOf('### Scheduled backups'));
});

test('the Render page takes the backup before a release in the service\u2019s Shell, where one can be taken', () => {
  const render = read('docs/deploy-render.md');
  const upgrades = render.slice(render.indexOf('\n## Upgrades\n'), render.indexOf('\n## Restoring a backup\n'));
  // Browser downloads are off unless set, and the blueprint does not set them: Backup and restore cannot take one there.
  assert.ok(!read('render.yaml').includes('VANTAGE_BROWSER_BACKUPS'));
  assert.doesNotMatch(upgrades, /Take a backup first from/);
  assert.match(upgrades, /\*\*Shell\*\*/);
  assert.match(upgrades, /`node scripts\/backup\.ts \/data\/[^`]+\.db`/, 'onto the disk: the rest of the host is lost at the next release');
  assert.match(upgrades, /Before the push, move it off the host .*unless the disk still has room for one more copy of the database/, 'the copy a start keeps before it migrates needs that room');
});

/** A section of a run book, from its heading to the next of the same level, on one line. */
const section = (text: string, heading: string) => (text.split(`\n## ${heading}\n`)[1] ?? '').split('\n## ')[0].replace(/\s+/g, ' ');

test('the steps for moving the service can be followed in the order they are written', () => {
  const move = section(read('docs/operations.md'), 'Moving the service to another host');
  // Each step needs the ones before it: the export its setting, the import a host that answers under its own address
  // (a split service refuses a name it does not know), and DNS a host that already holds the service.
  const order = ['Start maintenance', 'Set `VANTAGE_BROWSER_BACKUPS=true`', 'Export the service', 'Remove `VANTAGE_BROWSER_BACKUPS`',
    'its own temporary address', 'Complete setup', '**Import and replace**', 'Set the final addresses', 'Point DNS', 'End maintenance'];
  const at = order.map((step) => move.indexOf(step));
  for (const [i, step] of order.entries()) assert.ok(at[i] > (i ? at[i - 1] : -1), `${step} comes after ${order[i - 1] ?? 'nothing'}`);
  assert.match(move, /point DNS back and end maintenance on the old service/, 'or the service it goes back to stays closed');
  assert.match(move, /In place of step 5, only set those settings: the first start waits for the backup/);
  assert.match(move, /Add no passkey while the temporary address is in use/);
  assert.ok(move.includes(`${SERVICE_ARCHIVE_MAX_MB} MB`), 'the largest archive the import takes');
  assert.match(move, /`VANTAGE_SELF_REGISTRATION` as it was/);
  for (const file of ['docs/deploy-render.md', 'docs/deploy-mcen.md']) assert.ok(read(file).includes('(operations.md#moving-the-service-to-another-host)'), file);
});

test('the guides say self-registration is on unless it is set to false, as it is', () => {
  const legacy = { NODE_ENV: 'production', VANTAGE_DEPLOYMENT_PROFILE: 'legacy-public', VANTAGE_SECRET: 's'.repeat(32), VANTAGE_SETUP_TOKEN: 't'.repeat(24), VANTAGE_PUBLIC_URL: 'https://legacy.example.com' };
  assert.equal(loadConfig(legacy as NodeJS.ProcessEnv).selfRegistration, true);
  const line = read('docs/deploy-render.md').split('\n').find((l) => l.startsWith('- **Self-registration**'))!;
  assert.doesNotMatch(line, /Default is off/);
  assert.match(line, /on unless `VANTAGE_SELF_REGISTRATION=false`/);
  assert.match(line, /`render\.yaml` sets/);
  assert.match(read('render.yaml'), /key: VANTAGE_SELF_REGISTRATION\n\s+value: "false"/);
  assert.match(read('.env.example'), /VANTAGE_SELF_REGISTRATION=/);
});

test('the Render page restores into a new file, since its Shell goes when the service stops', () => {
  const restore = section(read('docs/deploy-render.md'), 'Restoring a backup');
  const order = ['restore.ts DRILL', 'Start maintenance', 'VANTAGE_DB=/data/vantage-restored-', 'REPLACE-DATABASE', 'set `VANTAGE_DB` to the new file', 'End maintenance'];
  const at = order.map((step) => restore.indexOf(step));
  for (const [i, step] of order.entries()) assert.ok(at[i] > (i ? at[i - 1] : -1), `${step} comes after ${order[i - 1] ?? 'nothing'}`);
  assert.match(restore, /Everything saved since the backup is lost/);
  assert.match(restore, /Rehearse this on a throwaway service first/);
  // No database is at the new path yet, so the backup says who may authorize it.
  assert.match(restore, /`--by` names an active Lead Vantage Administrator as the backup has them/);
  assert.match(restore, /room for one more copy, and for two when the backup is from an earlier release/);
  // A lineage file named in the settings is still written by the running service, so the restored database needs its own.
  assert.match(restore, /If `VANTAGE_LINEAGE_FILE` is set, .* give the restored database a new one/);
  assert.ok(restore.indexOf('VANTAGE_LINEAGE_FILE') < at[4], 'said before the settings are changed over');
  // The way back is the way there: each database is started with the lineage file that was written beside it.
  const step = (n: number) => restore.split(/ (?=\d\. )/).find((part) => part.startsWith(`${n}. `)) ?? '';
  assert.match(step(4), /note the values of `VANTAGE_DB` and, if it is set, `VANTAGE_LINEAGE_FILE`/);
  assert.match(step(5), /set `VANTAGE_DB` back to the value you noted, and `VANTAGE_LINEAGE_FILE` with it/);
  assert.match(step(6), /`\.lineage` files beside it, or the lineage file you noted/);
  assert.ok(read('docs/operations.md').includes('(deploy-render.md#restoring-a-backup)'));
});

test('the Render page keeps connected mailboxes through a change of secret, as the run book does', () => {
  const mailboxes = read('docs/deploy-render.md').split('\n').find((l) => l.startsWith('- **Microsoft 365 mailboxes**'))!;
  assert.ok(mailboxes.includes('(operations.md#changing-the-secret)'));
  assert.doesNotMatch(mailboxes, /makes stored tokens unreadable|every mailbox has to be authorized again/);
  assert.match(section(read('docs/operations.md'), 'Changing the secret'), /mailbox tokens/);
});
