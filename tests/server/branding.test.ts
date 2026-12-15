import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateSync } from 'node:zlib';
import { startApp, enroll, type TestApp } from './helpers.ts';
import type { SettingChange } from '../../shared/settings.ts';
import { uploadedBytes } from '../../server/services/branding.ts';

/**
 * Branding, bounded (ADR-0078): the service and each Unit Instance choose a palette, a density and a text size from
 * what Vantage offers, each a setting with its history, drafts and Put back; and each uploads a mark, a PNG checked for
 * type, size and shape and served only as an image, the service's to anyone and a Unit Instance's to its own people.
 */

type Person = { token: string; id: string };
let app: TestApp;
let op: Person;
let member: Person;
let manager: Person;
let records: Person;
let outsider: Person;
let g1lead: Person;
const get = (token: string | undefined, path: string) => app.call('GET', path, { token });
const post = (token: string, path: string, body: unknown = {}) => app.call('POST', path, { token, body });
const put = (token: string, path: string, body: unknown = {}) => app.call('PUT', path, { token, body });
const del = (token: string, path: string) => app.call('DELETE', path, { token });
const login = async (username: string) => (await app.login(username)).body.token as string;
const upload = (token: string, path: string, image: Buffer) => app.call('PUT', path, { token, raw: image, headers: { 'content-type': 'image/png' } });
const fetchMark = (token: string | undefined, path: string) => app.call('GET', path, { token, binary: true });
const lastAudit = (action: string) => app.ctx.db.prepare('SELECT actor_id, detail, org_id, category FROM audit_log WHERE action = ? ORDER BY seq DESC LIMIT 1').get(action) as
  { actor_id: string; detail: string; org_id: string | null; category: string } | undefined;

/** A whole PNG of one colour, width by height, as an image editor would save it. */
function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'latin1'), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bits per channel
  ihdr[9] = 2; // RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width * 3 }, (_, i) => [31, 111, 197][i % 3]))]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

async function inG8(username: string, role?: 'admin' | 'records') {
  const person = await app.register(username);
  await enroll(app, op.token, 'G8', person.id);
  if (role) assert.equal((await post(op.token, '/api/orgs/G8/roles', { user_id: person.id, role })).status, 201);
  return { id: person.id, token: await login(username) };
}

before(async () => {
  app = await startApp({ VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100' });
  op = await app.setupOperator();
  member = await inG8('brandmember');
  manager = await inG8('brandmanager', 'admin');
  records = await inG8('brandrecords', 'records');
  const o = await app.register('brandoutsider');
  outsider = { id: o.id, token: await login('brandoutsider') };
  const lead = await app.register('brandg1lead');
  assert.equal((await post(op.token, '/api/platform/orgs', { name: 'Example Command G-1', code: 'G1', owner_user_id: lead.id })).status, 201);
  g1lead = { id: lead.id, token: await login('brandg1lead') };
});
after(async () => { await app.close(); });

test('the service’s brand: a palette, density and text size Vantage offers, or null to follow Vantage’s own', async () => {
  const brandOf = async () => (await get(undefined, '/api/auth/setup')).body.brand;
  assert.deepEqual(await brandOf(), { accent: null, density: null, textSize: null, mark: null }, 'Vantage’s own until one is chosen');
  const saved = await put(op.token, '/api/platform/runtime', { accent: 'teal', density: 'compact', textSize: 'large' });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(await brandOf(), { accent: 'teal', density: 'compact', textSize: 'large', mark: null }, 'the sign-in page has it, before anyone signs in');
  assert.equal((await get(member.token, '/api/me')).body.instance.brand.accent, 'teal', 'and everyone signed in');
  for (const bad of [{ accent: 'neon' }, { density: 'cozy' }, { textSize: 'huge' }]) {
    assert.equal((await put(op.token, '/api/platform/runtime', bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await put(member.token, '/api/platform/runtime', { accent: 'rose' })).status, 403);
  const history = (await get(op.token, '/api/platform/settings/history?setting=accent')).body.changes as SettingChange[];
  assert.deepEqual([history[0].before, history[0].after], [null, 'teal']);
  assert.equal((await put(op.token, '/api/platform/settings/drafts/textSize', { value: 'standard' })).status, 200, 'drafted like any setting');
  assert.equal((await post(op.token, '/api/platform/settings/drafts/publish')).status, 200);
  assert.equal((await brandOf()).textSize, 'standard');
  assert.equal((await put(op.token, '/api/platform/runtime', { accent: null, density: null, textSize: null })).status, 200);
  assert.deepEqual(await brandOf(), { accent: null, density: null, textSize: null, mark: null });
});

test('a Unit Instance’s brand: set by its Unit Managers, seen by its members, put back and drafted like any setting', async () => {
  const unitBrand = async (token: string) => (await get(token, '/api/me')).body.unitDefaults.brand;
  assert.deepEqual(await unitBrand(member.token), { orgId: 'G8', accent: null, density: null, textSize: null, mark: null });
  const saved = await put(manager.token, '/api/orgs/G8/brand', { accent: 'forest', textSize: 'large' });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.brand, { accent: 'forest', density: null, textSize: 'large', mark: null });
  assert.deepEqual(await unitBrand(member.token), { orgId: 'G8', accent: 'forest', density: null, textSize: 'large', mark: null }, 'its members have it');
  assert.equal(await unitBrand(outsider.token), null, 'no Unit Instance, no brand of one');
  assert.equal((await get(op.token, '/api/platform/orgs/G8')).body.organization.settings.brand.accent, 'forest', 'Vantage staff see it with the Unit Instance’s settings');

  assert.equal((await put(manager.token, '/api/orgs/G8/brand', { accent: 'neon' })).status, 400);
  assert.equal((await put(manager.token, '/api/orgs/G8/brand', { font: 'Comic Sans' })).status, 400, 'nothing but the three choices: no font, no CSS');
  assert.equal((await put(records.token, '/api/orgs/G8/brand', { accent: 'rose' })).status, 403, 'a console role without org.settings');
  assert.equal((await put(member.token, '/api/orgs/G8/brand', { accent: 'rose' })).status, 404, 'a member without a console role');
  assert.equal((await put(g1lead.token, '/api/orgs/G8/brand', { accent: 'rose' })).status, 404, 'another Unit Instance’s Lead Unit Manager');
  assert.match(lastAudit('unit_brand_updated')?.detail ?? '', /palette: the service’s → forest/);

  const [change] = (await get(manager.token, '/api/orgs/G8/settings/history?setting=accent')).body.changes as SettingChange[];
  assert.equal((await post(manager.token, '/api/orgs/G8/settings/restore', { change_id: change.id })).status, 200, 'put back');
  assert.equal((await unitBrand(member.token)).accent, null, 'back to following the service');
  assert.equal((await put(manager.token, '/api/orgs/G8/settings/drafts/density', { value: 'compact' })).status, 200);
  assert.equal((await post(manager.token, '/api/orgs/G8/settings/drafts/publish')).status, 200);
  assert.equal((await unitBrand(member.token)).density, 'compact');
  assert.equal((await put(manager.token, '/api/orgs/G8/brand', { density: null, textSize: null })).status, 200);
});

test('a mark is a whole PNG of a sensible size and shape, checked before it is kept', async () => {
  const refused = async (image: Buffer, code: string) => {
    const res = await upload(op.token, '/api/platform/brand/mark', image);
    assert.equal(res.status, 400, `${code}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.code, code);
  };
  await refused(Buffer.alloc(0), 'mark_missing');
  await refused(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'mark_not_png');
  await refused(Buffer.from('GIF89a……not a png at all, padded well past the size of a PNG header'), 'mark_not_png');
  await refused(Buffer.concat([png(64, 64), Buffer.from('<html><script>alert(1)</script></html>')]), 'mark_not_png');
  await refused(png(16, 16), 'mark_too_small');
  await refused(png(2000, 40), 'mark_too_big');
  await refused(png(400, 40), 'mark_shape');
  await refused(Buffer.concat([png(64, 64).subarray(0, 33), Buffer.alloc(256 * 1024, 1), png(64, 64).subarray(-12)]), 'mark_too_large');
  const far = await upload(op.token, '/api/platform/brand/mark', Buffer.alloc(2 * 1024 * 1024, 1));
  assert.deepEqual([far.status, far.body.code], [413, 'too_large'], 'far over: refused before it is read');
  assert.equal((await get(undefined, '/api/auth/setup')).body.brand.mark, null, 'nothing refused was kept');
});

test('the service’s mark: uploaded by a Vantage Administrator, served to anyone as an image and nothing else', async () => {
  const image = png(96, 64);
  const saved = await upload(op.token, '/api/platform/brand/mark', image);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const version = saved.body.brand.mark as string;
  assert.match(version, /^[0-9a-f]{16}$/);
  assert.equal((await get(undefined, '/api/auth/setup')).body.brand.mark, version);
  const served = await fetchMark(undefined, '/api/brand/mark');
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), 'image/png');
  assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
  assert.match(served.headers.get('content-security-policy') ?? '', /sandbox/);
  assert.ok(served.buffer?.equals(image), 'the same bytes');
  assert.equal((await upload(member.token, '/api/platform/brand/mark', image)).status, 403);
  const entry = lastAudit('service_mark_changed');
  assert.equal(entry?.category, 'enterprise');
  assert.match(entry?.detail ?? '', /mark uploaded: 96 by 64 pixels/);
  assert.equal(((await get(op.token, '/api/platform/settings/history?setting=mark')).body.changes as SettingChange[])[0].after, version);

  assert.equal((await put(op.token, '/api/platform/settings/drafts/mark', { value: 'x' })).body.code, 'not_draftable', 'uploaded again, never drafted');
  const removed = await del(op.token, '/api/platform/brand/mark');
  assert.equal(removed.status, 200);
  assert.equal(removed.body.brand.mark, null);
  assert.equal((await fetchMark(undefined, '/api/brand/mark')).status, 404);
  assert.equal(lastAudit('service_mark_changed')?.detail, 'mark removed');
});

test('a Unit Instance’s mark: uploaded by its Unit Managers, seen by its own people and Vantage staff only', async () => {
  const image = png(128, 128);
  const saved = await upload(manager.token, '/api/orgs/G8/brand/mark', image);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const version = saved.body.brand.mark as string;
  assert.equal((await get(member.token, '/api/me')).body.unitDefaults.brand.mark, version, 'its members are told which');
  assert.equal((await fetchMark(member.token, '/api/brand/mark/G8')).status, 200, 'a member');
  assert.equal((await fetchMark(records.token, '/api/brand/mark/G8')).status, 200, 'a role holder');
  assert.equal((await fetchMark(op.token, '/api/brand/mark/G8')).status, 200, 'Vantage staff, who see its name');
  assert.equal((await fetchMark(outsider.token, '/api/brand/mark/G8')).status, 404, 'nobody else');
  assert.equal((await fetchMark(g1lead.token, '/api/brand/mark/G8')).status, 404, 'nor another Unit Instance');
  assert.equal((await fetchMark(undefined, '/api/brand/mark/G8')).status, 401, 'nor anyone signed out');
  assert.equal((await upload(records.token, '/api/orgs/G8/brand/mark', image)).status, 403);
  assert.equal((await upload(g1lead.token, '/api/orgs/G8/brand/mark', image)).status, 404);
  assert.equal(lastAudit('unit_mark_changed')?.org_id, 'G8');
  assert.equal((await del(manager.token, '/api/orgs/G8/brand/mark')).status, 200);
  assert.equal((await fetchMark(member.token, '/api/brand/mark/G8')).status, 404);
  assert.equal((await get(member.token, '/api/me')).body.unitDefaults.brand.mark, null);
});

test('a person’s own appearance follows their Unit Instance’s until they choose, and a null goes back to following', async () => {
  assert.equal((await put(member.token, '/api/me/prefs', { accent: 'violet', textSize: 'large' })).status, 200);
  assert.deepEqual((await get(member.token, '/api/me/prefs')).body, { accent: 'violet', textSize: 'large' });
  assert.equal((await put(member.token, '/api/me/prefs', { accent: null })).status, 200, 'null: follow again');
  assert.equal((await get(member.token, '/api/me/prefs')).body.accent, null);
  assert.equal((await put(member.token, '/api/me/prefs', { textSize: 'giant' })).status, 400);
});

test('an upload’s bytes are read only from a raw body, by its type, and copied', () => {
  const raw = Buffer.from([1, 2, 3]);
  const read = uploadedBytes(raw);
  assert.deepEqual([...read], [1, 2, 3]);
  assert.notEqual(read, raw, 'a copy, never the request’s own object');
  for (const body of ['abc', ['a', 'b'], { length: 3 }, null, undefined, 3]) assert.equal(uploadedBytes(body).length, 0, `no image in ${JSON.stringify(body)}`);
});
