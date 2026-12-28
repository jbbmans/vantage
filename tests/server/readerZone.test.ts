import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PASSWORD, pdfLayout, startApp, type TestApp } from './helpers.ts';
import { requestZone, zoneOf } from '../../server/lib/zone.ts';
import { isoDay, zonedDay } from '../../server/lib/clock.ts';
import { readZip } from '../../server/lib/zip.ts';
import { calendarNow, setCalendarZone } from '../../src/lib/calendar.ts';
import type { ReportDocument } from '../../shared/reportCatalog.ts';
import type { DrillResponse } from '../../shared/unitAnalytics.ts';

/**
 * The page counts a person's days where the device is, unless they chose a zone of their own, and sends that zone with
 * every request (x-vantage-zone). The server counts the same days: the zone they chose, else the device's, else the
 * instance's. Before, a person in Central on an instance on Eastern time saw work logged between 11 pm and midnight
 * fall out of a period that ended "today" (the defect #163 left open). Every case here is invented.
 */

let app: TestApp;
let op: { token: string; id: string; unitId: string };
let unit: string;

// 04:30 UTC on 1 October 2026 is 11:30 pm on 30 September in Chicago and 12:30 am on 1 October in New York.
const LATE = { ref: 'LATE-SEP-30', opened: '2026-10-01T04:30:00.000Z' };
const SEPTEMBER = 'from=2026-09-01&to=2026-09-30';
const OCTOBER = 'from=2026-10-01&to=2026-10-31';

const ask = (path: string, zone?: string) => app.call('GET', path, { token: op.token, headers: zone ? { 'x-vantage-zone': zone } : {} });
const setZone = async (timezone: string | null) => assert.equal((await app.call('PUT', '/api/me/profile', { token: op.token, body: { timezone } })).status, 200);
/** The cases the unit's casework figure counts as opened in the month, as the page in `zone` asks for it. */
const openedIn = async (window: string, month: string, zone?: string) => {
  const res = await ask(`/api/org/units/${unit}/analytics/work/drill?${window}&visual=work_flow&key=${month}&series=opened`, zone);
  if (res.status === 404) return [];
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return (res.body as DrillResponse).records.map((r) => r.title);
};
const financialOpened = async (window: string, zone?: string) => {
  const res = await ask(`/api/report-center/run?type=financial&subject=unit&unit_id=${unit}&period=last90&${window}`, zone);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return (res.body as ReportDocument).summary.find((f) => f.label === 'Opened in the period')?.value;
};
const listedOn = async (window: string, zone?: string) => {
  const res = await ask(`/api/report-center/run?type=custom&dataset=work&subject=unit&unit_id=${unit}&columns=reference,opened&${window}`, zone);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const rows = (res.body as ReportDocument).sections.flatMap((s) => s.tables).find((t) => t.id === 'rows')!.rows;
  return rows.find((r) => r.reference === LATE.ref)?.opened ?? null;
};
const dayAfter = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

before(async () => {
  app = await startApp({ VANTAGE_TIMEZONE: 'America/New_York' });
  op = await app.setupOperator();
  unit = op.unitId;
  const made = await app.call('POST', '/api/work/items', { token: op.token, body: { title: `Case ${LATE.ref}`, reference: LATE.ref, unit_id: unit, visibility: 'unit' } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  app.ctx.db.prepare("UPDATE work_items SET created_at = ?, updated_at = ?, stage = 'not_started', state = 'open' WHERE id = ?").run(LATE.opened, LATE.opened, made.body.id);
});
after(async () => { await app.close(); });

test('a request names its page’s zone by its name only, and a name that is not a zone is ignored', () => {
  for (const zone of ['America/Chicago', 'Pacific/Honolulu', 'UTC', 'Etc/GMT+5', 'America/Argentina/Buenos_Aires']) assert.equal(requestZone(zone), zone);
  for (const bad of [undefined, '', '+05:00', 'UTC+05:00', 'Not/A_Zone', 'America/Chicago; DROP TABLE users', 'America/Chicago\n', `A/${'b'.repeat(80)}`, '../etc/passwd']) {
    assert.equal(requestZone(bad), null, String(bad));
  }
});

test('a person’s days are on the zone they chose, else their device’s, else the instance’s', () => {
  const ctx = app.ctx;
  assert.equal(zoneOf(ctx, { timezone: 'Pacific/Honolulu', deviceZone: 'Asia/Tokyo' }), 'Pacific/Honolulu');
  assert.equal(zoneOf(ctx, { timezone: null, deviceZone: 'America/Chicago' }), 'America/Chicago');
  assert.equal(zoneOf(ctx, { timezone: 'Not/A_Zone', deviceZone: 'America/Chicago' }), 'America/Chicago');
  assert.equal(zoneOf(ctx, { timezone: null, deviceZone: 'Not/A_Zone' }), 'America/New_York');
  assert.equal(zoneOf(ctx, { timezone: null }), 'America/New_York');
  assert.equal(zoneOf(ctx, null), 'America/New_York');
});

test('a page in Central, with no zone chosen, counts work from 11:30 pm Central on the day it shows it on', async () => {
  // The page in Chicago: opened on 30 September, in September's figures and report, not October's.
  assert.deepEqual(await openedIn(SEPTEMBER, '2026-09', 'America/Chicago'), [`Case ${LATE.ref}`]);
  assert.deepEqual(await openedIn(OCTOBER, '2026-10', 'America/Chicago'), []);
  assert.equal(await financialOpened(SEPTEMBER, 'America/Chicago'), 1);
  assert.equal(await listedOn(SEPTEMBER, 'America/Chicago'), '2026-09-30');
  // A request that names no zone (a script, an old page) is counted on the instance's calendar, as before.
  assert.deepEqual(await openedIn(SEPTEMBER, '2026-09'), []);
  assert.deepEqual(await openedIn(OCTOBER, '2026-10'), [`Case ${LATE.ref}`]);
  assert.equal(await financialOpened(SEPTEMBER), 0);
  assert.equal(await listedOn(OCTOBER), '2026-10-01');
});

test('a zone the person chose is theirs wherever the device is', async () => {
  await setZone('America/New_York');
  try {
    // Chose Eastern, travelling with a device in Chicago: the case is October's, as their own settings say.
    assert.deepEqual(await openedIn(SEPTEMBER, '2026-09', 'America/Chicago'), []);
    assert.deepEqual(await openedIn(OCTOBER, '2026-10', 'America/Chicago'), [`Case ${LATE.ref}`]);
    assert.equal(await listedOn(OCTOBER, 'America/Chicago'), '2026-10-01');
  } finally { await setZone(null); }
  assert.deepEqual(await openedIn(SEPTEMBER, '2026-09', 'America/Chicago'), [`Case ${LATE.ref}`]);
});

test('named periods are counted where the reader is: the report library, the analysis and the input PDF', async () => {
  // Kiritimati (UTC+14) is always a calendar day ahead of Honolulu (UTC-10), at every hour.
  const [ahead, behind] = ['Pacific/Kiritimati', 'Pacific/Honolulu'];
  const shown = async (zone: string) => {
    const res = await ask('/api/report-center/run?type=activity&subject=self&period=last30', zone);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return String((res.body as ReportDocument).period!.to);
  };
  // A rolling period ends today on paper: the reader's today.
  assert.equal(await shown(ahead), zonedDay(ahead));
  assert.equal(await shown(behind), zonedDay(behind));
  assert.equal(await shown(ahead), dayAfter(await shown(behind)));

  const analysisEnd = async (zone: string) => {
    const res = await ask('/api/reports/analysis?period=last30', zone);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.period.to as string;
  };
  assert.equal(await analysisEnd(ahead), dayAfter(await analysisEnd(behind)));

  // The input PDF is drawn after a wait, on the account read again: it still counts the page's days, and says so.
  for (const zone of [ahead, behind]) {
    const report = await ask('/api/reports?period=last30', zone);
    assert.equal(report.status, 200, JSON.stringify(report.body));
    assert.equal(report.body.generatedAt, zonedDay(zone));
    const pdf = await app.call('GET', '/api/reports/pdf?period=last30', { token: op.token, headers: { 'x-vantage-zone': zone }, binary: true });
    assert.equal(pdf.status, 200);
    const text = pdfLayout(pdf.buffer!).flatMap((p) => p.runs.map((r) => r.text)).join(' ');
    assert.ok(text.includes(`Prepared ${zonedDay(zone)}`), `${zone}: the file is prepared on the page's today`);
  }
});

test('a personal export is named for the reader’s day in every format; the moment it was made stays in UTC', async () => {
  assert.equal((await app.call('POST', '/api/auth/sudo', { token: op.token, body: { password: PASSWORD } })).status, 200);
  const download = async (query: string, zone: string) => {
    const res = await app.call('GET', `/api/me/export?${query}`, { token: op.token, headers: { 'x-vantage-zone': zone }, binary: true });
    assert.equal(res.status, 200, query);
    return { name: /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? '', buffer: res.buffer! };
  };
  // A calendar day apart at every hour, so one of the two is never the UTC day.
  for (const zone of ['Pacific/Kiritimati', 'Pacific/Honolulu']) {
    const day = zonedDay(zone);
    const json = await download('format=json', zone);
    assert.ok(json.name.endsWith(`-${day}.json`), `${zone}: ${json.name} is named for ${day}`);
    assert.ok(Math.abs(Date.parse(JSON.parse(json.buffer.toString('utf8')).exported_at) - Date.now()) < 60_000, 'exported_at is the moment, not the reader’s day');
    assert.ok((await download('format=json&sections=awards,trainings', zone)).name.endsWith(`-${day}-selected.json`));
    assert.ok((await download('format=xlsx', zone)).name.endsWith(`-${day}.xlsx`));
    assert.ok((await download('format=csv&sections=awards', zone)).name.endsWith(`-${day}.csv`));
    assert.ok((await download('format=csv&sections=profile', zone)).name.endsWith(`-profile-${day}.csv`));
    const zip = await download('format=zip', zone);
    assert.ok(zip.name.endsWith(`-${day}.zip`), `${zone}: ${zip.name} is named for ${day}`);
    const readme = readZip(zip.buffer).get('README.txt')!.toString('utf8');
    assert.ok(readme.includes(`(${day})`), `${zone}: the README gives the same day as the name`);
  }
});

test('the page counts a chosen zone’s today as the server does, and its own with none or an unknown one', () => {
  try {
    // A calendar day apart at every hour: each reads its own today, the day the server reads there.
    for (const zone of ['Pacific/Kiritimati', 'Pacific/Honolulu', 'America/Chicago']) {
      setCalendarZone(zone);
      assert.equal(isoDay(calendarNow()), zonedDay(zone), zone);
    }
    for (const none of [null, '', 'Not/A_Zone']) {
      setCalendarZone(none);
      assert.equal(isoDay(calendarNow()), isoDay(new Date()), String(none));
    }
  } finally { setCalendarZone(null); }
});

test('the zone a page sends is never stored or sent back', async () => {
  const me = await ask('/api/me', 'Asia/Tokyo');
  assert.equal(me.status, 200);
  assert.equal('deviceZone' in me.body.user, false);
  assert.equal(me.body.user.timezone ?? null, null);
  const row = app.ctx.db.prepare('SELECT timezone FROM users WHERE id = ?').get(op.id) as { timezone: string | null };
  assert.equal(row.timezone, null);
});
