import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AppContext } from '../../server/context.ts';
import { provisionCommandDirectory } from '../../server/services/commandDirectory.ts';
import { verifyAuditChain } from '../../server/services/audit.ts';
import { startApp } from './helpers.ts';
import type { OrgListing } from '../../shared/api/platform.ts';

// Only the directory function receives the deployment settings. Everything runs on the test app's in-memory database.
function installation(ctx: AppContext): AppContext {
  return { ...ctx, config: { ...ctx.config, production: true, test: false, accessMode: 'accounts',
    urls: { ...ctx.config.urls, site: 'https://www.vantageusmc.com' },
    deployment: { ...ctx.config.deployment, profile: 'legacy-public', topology: 'shared' } } };
}

function unit(ctx: AppContext, code: string, name: string, parent: string | null = null) {
  ctx.db.prepare("INSERT INTO units (id, code, name, echelon, parent_id, created_at) VALUES (?, ?, ?, 'command', ?, ?)")
    .run(code, code, name, parent, new Date().toISOString());
}

test('HQMC groups two separate instances, preserving the MARFORRES chain and granting no roles', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const lead = await app.register('reservelead');
    const made = await app.call('POST', '/api/platform/orgs', { token: op.token,
      body: { name: 'Marine Forces Reserve', short_name: 'MARFORRES', code: 'RES', owner_user_id: lead.id } });
    assert.equal(made.status, 201, made.text);
    const ctx = installation(app.ctx);
    const { db } = ctx;
    unit(ctx, 'SECTION', 'G-8', 'RES');
    const unchanged = () => ['unit_members', 'org_roles', 'member_roles', 'roles'].map((table) => db.prepare(`SELECT * FROM ${table}`).all());
    const before = unchanged();
    const branch = () => db.prepare("SELECT * FROM units WHERE org_id = 'RES' ORDER BY id").all();
    const original = branch();
    assert.match(provisionCommandDirectory(ctx) ?? '', /^applied/);
    assert.deepEqual(unchanged(), before);
    assert.deepEqual(branch(), original);
    const list = await app.call('GET', '/api/platform/orgs', { token: op.token });
    assert.equal(list.status, 200);
    const rows = list.body.organizations as OrgListing[];
    const row = (id: string) => rows.find((o) => o.id === id)!;
    assert.equal(row('HQMC').higher_command_id, null);
    assert.equal(row('G8').higher_command_id, null);
    assert.equal(row('RES').higher_command_id, 'HQMC');
    assert.equal(row('MIRAMAR').higher_command_id, 'HQMC');
    assert.equal(row('MIRAMAR').duty_station, true);
    assert.equal(row('RES').counts.units, 2);
    for (const id of ['HQMC', 'MIRAMAR']) {
      assert.equal(row(id).counts.members, 0);
      assert.equal(row(id).counts.owners, 0);
      const root = db.prepare('SELECT org_id, parent_id FROM units WHERE id = ?').get(id);
      assert.deepEqual(root, { org_id: id, parent_id: null });
    }
    const token = (await app.login('reservelead')).body.token as string;
    assert.equal((await app.call('GET', '/api/orgs/RES/overview', { token })).status, 200);
    assert.equal((await app.call('GET', '/api/orgs/MIRAMAR/overview', { token })).status, 404);
    assert.equal((await app.call('GET', '/api/orgs/HQMC/overview', { token })).status, 404);
    assert.throws(() => db.prepare("UPDATE units SET parent_id = 'RES' WHERE id = 'MIRAMAR'").run());

    // And from above: whoever runs HQMC runs HQMC alone, though the directory lists the other two beneath it.
    const above = await app.register('hqlead');
    const named = await app.call('POST', '/api/platform/orgs/HQMC/owner', { token: op.token, body: { user_id: above.id } });
    assert.equal(named.status, 200, named.text);
    const down = (await app.login('hqlead')).body.token as string;
    assert.equal((await app.call('GET', '/api/orgs/HQMC/overview', { token: down })).status, 200);
    assert.equal((await app.call('GET', '/api/org/units/HQMC/dashboard', { token: down })).status, 200, 'a first Lead Unit Manager leads its top unit too');
    const me = await app.call('GET', '/api/me', { token: down });
    assert.deepEqual(me.body.views.map((v: { id: string }) => v.id), ['HQMC']);
    assert.deepEqual(me.body.orgs.map((o: { id: string }) => o.id), ['HQMC']);
    for (const id of ['RES', 'MIRAMAR']) {
      assert.equal((await app.call('GET', `/api/orgs/${id}/overview`, { token: down })).status, 404, `the ${id} console`);
    }
    for (const id of ['RES', 'SECTION', 'MIRAMAR']) {
      assert.equal((await app.call('GET', `/api/org/units/${id}/dashboard`, { token: down })).status, 403, `the ${id} dashboard`);
    }
    const chain = verifyAuditChain(ctx);
    assert.equal(chain.ok, true);
    assert.equal(provisionCommandDirectory(ctx), 'already applied');
    assert.deepEqual(verifyAuditChain(ctx), chain);
  } finally { await app.close(); }
});

test('only the intended site and a unique active root qualify, and a conflicting team stays put', async () => {
  const app = await startApp();
  try {
    const ctx = installation(app.ctx);
    assert.match(provisionCommandDirectory(ctx) ?? '', /^skipped/);
    unit(ctx, 'MARFORRES', 'Marine Forces Reserve');
    for (const changes of [
      { test: true }, { production: false }, { accessMode: 'demo' as const },
      { deployment: { ...ctx.config.deployment, topology: 'dedicated' as const } },
      { deployment: { ...ctx.config.deployment, profile: 'mcen' as const } },
      { urls: { ...ctx.config.urls, site: 'https://another.example.mil' } },
    ]) assert.equal(provisionCommandDirectory({ ...ctx, config: { ...ctx.config, ...changes } }), null);
    unit(ctx, 'WEST', 'Miramar', 'MARFORRES');
    assert.match(provisionCommandDirectory(ctx) ?? '', /^skipped/);
    assert.deepEqual(ctx.db.prepare('SELECT id FROM organizations').all(), [{ id: 'MARFORRES' }]);
    assert.equal(ctx.db.prepare("SELECT 1 FROM meta WHERE key = 'higher_command:MARFORRES'").get(), undefined);
  } finally { await app.close(); }
});

test('existing roots are reused and a failed setup rolls back the roots, links, receipt and audit together', async () => {
  const app = await startApp();
  try {
    const ctx = installation(app.ctx);
    const { db } = ctx;
    unit(ctx, 'RES', 'MARFORRES G-8');
    db.exec(`CREATE TEMP TRIGGER simulate_failure BEFORE INSERT ON meta WHEN NEW.key = 'higher_command:MIRAMAR'
      BEGIN SELECT RAISE(ABORT, 'test failure'); END`);
    const before = verifyAuditChain(ctx);
    assert.throws(() => provisionCommandDirectory(ctx), /test failure/);
    assert.deepEqual(verifyAuditChain(ctx), before);
    assert.deepEqual(db.prepare('SELECT id FROM units').all(), [{ id: 'RES' }]);
    assert.equal(db.prepare("SELECT 1 FROM meta WHERE key = 'higher_command:RES'").get(), undefined);
    db.exec('DROP TRIGGER simulate_failure');
    unit(ctx, 'HQ', 'Headquarters Marine Corps');
    unit(ctx, 'WEST', 'MCAS Miramar');
    assert.match(provisionCommandDirectory(ctx) ?? '', /^applied/);
    assert.deepEqual(db.prepare('SELECT id FROM organizations ORDER BY id').all(), [{ id: 'HQ' }, { id: 'RES' }, { id: 'WEST' }]);
    assert.deepEqual(db.prepare("SELECT value FROM meta WHERE key = 'higher_command:WEST'").get(), { value: 'HQ' });
    assert.deepEqual(db.prepare("SELECT echelon, location FROM units WHERE id = 'WEST'").get(), { echelon: 'duty_station', location: 'Miramar' });
  } finally { await app.close(); }
});
