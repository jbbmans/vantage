import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../../server/config.ts';
import { backupHistory } from '../../server/services/backupLog.ts';
import { newestScheduledBackup, pruneScheduledBackups, takeScheduledBackup } from '../../server/services/scheduledBackup.ts';
import { scheduledJobs } from '../../server/app.ts';
import { startApp } from './helpers.ts';

/**
 * Backups on the service's own schedule (H7 of the 17 December audit). Each is taken by scripts/backup.ts, so it is
 * checked and recorded as one taken by hand is; one is taken only when the newest is as old as the schedule; and only
 * the service's own copies beyond the number kept are removed.
 */

const configFor = (env: Record<string, string>) => loadConfig({ ...process.env, NODE_ENV: 'test', VANTAGE_TEST: '1', VANTAGE_DB: '/tmp/x.db', VANTAGE_SECRET: 'test-secret-test-secret-test-secret-1234', ...env } as NodeJS.ProcessEnv);

test('the schedule is off until VANTAGE_BACKUP_DIR names a place, and then reads its own numbers', () => {
  assert.equal(configFor({}).operations.scheduledBackups, null);
  assert.equal(configFor({ VANTAGE_DB: ':memory:', VANTAGE_BACKUP_DIR: '/var/data/backups' }).operations.scheduledBackups, null, 'nothing to back up in memory');
  assert.deepEqual(configFor({ VANTAGE_BACKUP_DIR: '/var/data/backups' }).operations.scheduledBackups, { dir: '/var/data/backups', everyHours: 24, keep: 7 });
  assert.deepEqual(configFor({ VANTAGE_BACKUP_DIR: '/var/data/backups', VANTAGE_BACKUP_EVERY_HOURS: '6', VANTAGE_BACKUPS_KEPT: '14' }).operations.scheduledBackups, { dir: '/var/data/backups', everyHours: 6, keep: 14 });
});

test('a scheduled backup is taken, checked and recorded, is not taken again before it is due, and the oldest go past the number kept', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vantage-scheduled-'));
  const backups = join(dir, 'backups');
  const app = await startApp({ VANTAGE_DB: join(dir, 'vantage.db'), VANTAGE_BACKUP_DIR: backups, VANTAGE_BACKUPS_KEPT: '2' });
  try {
    await app.setupOperator();
    // The job is not armed in a test process; the service arms it everywhere else.
    assert.ok(!scheduledJobs(app.ctx).some((j) => j.name === 'scheduled_backup'));

    const first = await takeScheduledBackup(app.ctx, new Date('2026-12-18T02:00:00Z'));
    assert.match(first, /^Backed up to .*vantage-scheduled-20261218T020000Z\.db, checked and recorded\.$/);
    assert.ok(existsSync(join(backups, 'vantage-scheduled-20261218T020000Z.db.sha256')), 'its SHA-256 is kept beside it');
    assert.equal(backupHistory(app.ctx.db).at(-1)?.method, 'server', 'recorded as a server backup');

    assert.match(await takeScheduledBackup(app.ctx, new Date('2026-12-18T20:00:00Z')), /^Not due/);
    // A day later, less the few minutes an hourly look may fall short, it is due.
    assert.match(await takeScheduledBackup(app.ctx, new Date('2026-12-19T01:55:00Z')), /^Backed up/);
    // Someone else's file in the same directory is never counted or removed.
    writeFileSync(join(backups, 'by-hand.db'), 'kept');
    const third = await takeScheduledBackup(app.ctx, new Date('2026-12-20T02:00:00Z'));
    assert.match(third, /1 older scheduled copy removed/);
    assert.deepEqual(readdirSync(backups).filter((n) => n.endsWith('.db')).sort(), ['by-hand.db', 'vantage-scheduled-20261219T015500Z.db', 'vantage-scheduled-20261220T020000Z.db']);
    assert.equal(newestScheduledBackup(backups)?.name, 'vantage-scheduled-20261220T020000Z.db');
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('a copy cut off partway is not a backup: the next look takes one, and what was left goes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vantage-scheduled-'));
  const backups = join(dir, 'backups');
  const app = await startApp({ VANTAGE_DB: join(dir, 'vantage.db'), VANTAGE_BACKUP_DIR: backups, VANTAGE_BACKUPS_KEPT: '1' });
  const scheduled = () => readdirSync(backups).filter((n) => n.startsWith('vantage-scheduled-')).sort();
  // What a stop of the service, or a run past its time limit, leaves: the file, and no .sha256, which is written last.
  const leave = (stamp: string) => { for (const suffix of ['', '-journal']) writeFileSync(join(backups, `vantage-scheduled-${stamp}.db${suffix}`), 'part of a copy'); };
  try {
    await app.setupOperator();
    mkdirSync(backups);
    leave('20261218T020000Z');
    assert.equal(newestScheduledBackup(backups), null, 'a file that never passed its check is not a copy');
    assert.match(await takeScheduledBackup(app.ctx, new Date('2026-12-18T03:00:00Z')), /^Backed up to .*20261218T030000Z\.db, checked and recorded\.$/);
    assert.deepEqual(scheduled(), ['vantage-scheduled-20261218T030000Z.db', 'vantage-scheduled-20261218T030000Z.db.sha256'], 'what was left is gone, and no copy was counted as removed');

    // Newer than the copy there is: it does not put off the next one, and never takes that copy's place.
    leave('20261219T025000Z');
    assert.equal(newestScheduledBackup(backups)?.name, 'vantage-scheduled-20261218T030000Z.db');
    assert.equal(pruneScheduledBackups(backups, 1), 0, 'one copy and one kept: the copy stays');
    assert.ok(existsSync(join(backups, 'vantage-scheduled-20261218T030000Z.db')));
    assert.match(await takeScheduledBackup(app.ctx, new Date('2026-12-19T03:00:00Z')), /1 older scheduled copy removed/);
    assert.deepEqual(scheduled(), ['vantage-scheduled-20261219T030000Z.db', 'vantage-scheduled-20261219T030000Z.db.sha256']);
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('the run book’s example folder is on the disk the blueprint gives the service', () => {
  const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
  const disk = /mountPath: (\S+)/.exec(read('render.yaml'))![1];
  const example = /`VANTAGE_BACKUP_DIR`:[\s\S]*?such as `([^`]+)`/.exec(read('docs/operations.md'))![1];
  assert.ok(example.startsWith(`${disk}/`), `${example} is not on ${disk}, the only place there the service account may write`);
});

test('a backup that cannot be written fails the run and leaves the copies already there', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vantage-scheduled-'));
  // A file where the directory should be: the copy cannot be made.
  writeFileSync(join(dir, 'blocked'), 'not a directory');
  const app = await startApp({ VANTAGE_DB: join(dir, 'vantage.db'), VANTAGE_BACKUP_DIR: join(dir, 'blocked', 'backups') });
  try {
    await app.setupOperator();
    await assert.rejects(takeScheduledBackup(app.ctx), /The scheduled backup failed/);
    mkdirSync(join(dir, 'kept'));
    writeFileSync(join(dir, 'kept', 'vantage-scheduled-20261201T000000Z.db'), 'x');
    writeFileSync(join(dir, 'kept', 'vantage-scheduled-20261201T000000Z.db.sha256'), 'x');
    assert.equal(pruneScheduledBackups(join(dir, 'kept'), 1), 0, 'one copy and one kept: nothing goes');
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
