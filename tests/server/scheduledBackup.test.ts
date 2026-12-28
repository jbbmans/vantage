import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, truncateSync, writeFileSync, type StatsFs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../../server/config.ts';
import { backupHistory } from '../../server/services/backupLog.ts';
import { newestScheduledBackup, noRoomForBackup, pruneScheduledBackups, takeScheduledBackup } from '../../server/services/scheduledBackup.ts';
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

/** A production start, as the commercial copy runs on Render, with nothing about backups set. */
const productionFor = (env: Record<string, string>) => loadConfig({
  PATH: process.env.PATH, NODE_ENV: 'production', VANTAGE_DB: '/var/data/vantage.db', VANTAGE_SECRET: 'x'.repeat(64), VANTAGE_SETUP_TOKEN: 'y'.repeat(32), VANTAGE_PUBLIC_URL: 'https://vantageusmc.com', ...env,
} as NodeJS.ProcessEnv);

test('in production the database is backed up beside itself unless told otherwise; an MCEN host keeps its own plan', () => {
  assert.deepEqual(productionFor({}).operations.scheduledBackups, { dir: '/var/data/backups', everyHours: 24, keep: 3 }, 'three copies beside the database');
  assert.equal(productionFor({ VANTAGE_BACKUP_DIR: 'off' }).operations.scheduledBackups, null, 'off turns it off');
  assert.deepEqual(productionFor({ VANTAGE_BACKUP_DIR: '/mnt/copies' }).operations.scheduledBackups, { dir: '/mnt/copies', everyHours: 24, keep: 7 }, 'a directory set keeps its own number');
  const mcen = productionFor({ VANTAGE_PUBLIC_URL: '', VANTAGE_DEPLOYMENT_PROFILE: 'mcen', VANTAGE_APP_URL: 'https://vantage.example.mil', CAC_MODE: 'proxy', CAC_PROXY_SECRET: 'z'.repeat(64), VANTAGE_AUDIT_SYSLOG: 'tls://siem.example.mil:6514' });
  assert.equal(mcen.operations.scheduledBackups, null);
});

test('a backup is taken only with room for the copy and a margin left for the live database', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vantage-room-'));
  try {
    const db = join(dir, 'vantage.db');
    writeFileSync(db, Buffer.alloc(8 * 1_048_576));
    const disk = (freeMb: number) => (_at: string) => ({ bavail: freeMb * 256, bsize: 4096, blocks: 1024 * 256 }) as StatsFs;
    // A 1 GB disk keeps about 102 MB free after the copy, so an 8 MB database needs about 111 MB.
    assert.equal(noRoomForBackup(db, join(dir, 'backups'), disk(500)), null, 'plenty of room');
    assert.match(noRoomForBackup(db, join(dir, 'backups'), disk(100)) ?? '', /^Not taken: a copy needs about 111 MB free in .*backups.*and there are 100 MB\./);
    const real = noRoomForBackup(db, join(dir, 'backups', 'not', 'yet'));
    assert.ok(real === null || real.startsWith('Not taken:'), 'the real disk is read from the nearest folder that exists, whatever it holds');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a backup leaves the room the copy before an upgrade needs, when both are on one disk', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vantage-room-'));
  try {
    const db = join(dir, 'vantage.db');
    writeFileSync(db, '');
    // 210 MB without writing them: only the size is read.
    truncateSync(db, 210 * 1_048_576);
    const disk = (freeMb: number) => (_at: string) => ({ bavail: freeMb * 256, bsize: 4096, blocks: 1024 * 256 }) as StatsFs;
    // On a 1 GB disk a tenth is less than this database, so a copy taken at 394 MB free would leave 184 MB, and the next
    // build with a migration would refuse to start for want of 211 MB.
    assert.match(noRoomForBackup(db, join(dir, 'backups'), disk(394)) ?? '', /^Not taken: a copy needs about 421 MB free in .* and there are 394 MB\./);
    assert.equal(noRoomForBackup(db, join(dir, 'backups'), disk(421)), null, 'room for this copy and the one before an upgrade');
    // The copy before an upgrade goes to another disk: this one keeps only what the live database needs.
    assert.equal(noRoomForBackup(db, join(dir, 'backups'), disk(394), '/proc'), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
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

test('what a cut-off copy left goes before the room for the next one is measured, so it cannot stop every backup after it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vantage-scheduled-'));
  const backups = join(dir, 'backups');
  const app = await startApp({ VANTAGE_DB: join(dir, 'vantage.db'), VANTAGE_BACKUP_DIR: backups });
  const left = join(backups, 'vantage-scheduled-20261218T020000Z.db');
  // A 1 GB disk that the part of a copy fills: there is room again once it is gone.
  const disk = () => ({ bavail: (existsSync(left) ? 1 : 500) * 256, bsize: 4096, blocks: 1024 * 256 }) as StatsFs;
  try {
    await app.setupOperator();
    mkdirSync(backups);
    writeFileSync(left, 'part of a copy');
    assert.match(await takeScheduledBackup(app.ctx, new Date('2026-12-18T03:00:00Z'), disk), /^Backed up to .*20261218T030000Z\.db, checked and recorded\.$/);
    assert.equal(existsSync(left), false);

    // One begun within the time limit may still be being written, so it stays, and the run says there is no room.
    const writing = join(backups, 'vantage-scheduled-20261219T025000Z.db');
    writeFileSync(writing, 'part of a copy');
    await assert.rejects(takeScheduledBackup(app.ctx, new Date('2026-12-19T03:00:00Z'), () => ({ bavail: 256, bsize: 4096, blocks: 1024 * 256 }) as StatsFs), /^Error: Not taken: a copy needs about \d+ MB free/);
    assert.ok(existsSync(writing));
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('with no room for the next copy, the copies beyond the number kept go first, so keeping fewer makes room as the run says', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vantage-scheduled-'));
  const backups = join(dir, 'backups');
  const app = await startApp({ VANTAGE_DB: join(dir, 'vantage.db'), VANTAGE_BACKUP_DIR: backups, VANTAGE_BACKUPS_KEPT: '1' });
  const copies = () => readdirSync(backups).filter((n) => n.endsWith('.db')).sort();
  const old = ['vantage-scheduled-20261215T020000Z.db', 'vantage-scheduled-20261216T020000Z.db', 'vantage-scheduled-20261217T020000Z.db'];
  const leave = () => { for (const name of old) { writeFileSync(join(backups, name), 'a copy'); writeFileSync(join(backups, `${name}.sha256`), 'its sum'); } };
  // A 1 GB disk where each copy there takes 200 MB: three leave too little room for another, and one leaves enough.
  const disk = () => ({ bavail: (700 - copies().length * 200) * 256, bsize: 4096, blocks: 1024 * 256 }) as StatsFs;
  try {
    await app.setupOperator();
    mkdirSync(backups);
    leave();
    assert.match(await takeScheduledBackup(app.ctx, new Date('2026-12-18T02:00:00Z'), disk), /^Backed up to .*20261218T020000Z\.db, checked and recorded; 3 older scheduled copies removed\.$/);
    assert.deepEqual(readdirSync(backups).sort(), ['vantage-scheduled-20261218T020000Z.db', 'vantage-scheduled-20261218T020000Z.db.sha256']);

    // Still no room with the older ones gone: the run says so and what went, and the newest copy up to the number kept stays.
    rmSync(join(backups, 'vantage-scheduled-20261218T020000Z.db'));
    rmSync(join(backups, 'vantage-scheduled-20261218T020000Z.db.sha256'));
    leave();
    await assert.rejects(takeScheduledBackup(app.ctx, new Date('2026-12-18T02:00:00Z'), () => ({ bavail: 256, bsize: 4096, blocks: 1024 * 256 }) as StatsFs), /^Error: Not taken: a copy needs about \d+ MB free.* 2 older scheduled copies were removed first to make room\.$/);
    assert.deepEqual(copies(), old.slice(-1));

    // With room for it, nothing goes before the new copy has passed: here it cannot be written, and the older ones stay.
    leave();
    mkdirSync(join(backups, 'vantage-scheduled-20261218T020000Z.db'));
    await assert.rejects(takeScheduledBackup(app.ctx, new Date('2026-12-18T02:00:00Z'), () => ({ bavail: 900 * 256, bsize: 4096, blocks: 1024 * 256 }) as StatsFs), /^Error: The scheduled backup failed: (?!.*removed)/);
    assert.deepEqual(copies(), [...old, 'vantage-scheduled-20261218T020000Z.db']);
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
