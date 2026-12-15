import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROLE_TEMPLATE, PERMISSIONS } from '../../shared/permissions.ts';
import { isFireTeamLeaderBillet, teamConsoleUnits } from '../../shared/teamConsole.ts';

const ftl = ROLE_TEMPLATE.find((r) => r.key === 'fire-team-leader')!;
const marine = ROLE_TEMPLATE.find((r) => r.key === 'marine')!;
const membership = (id: string, billet: string | null, parent: string | null = 'command') => ({ unit_id: id, parent_id: parent, billet, unit_name: id, unit_short: null });
const role = (id: string, template = ftl) => ({ unit_id: id, position: template.position, permissions: template.permissions });
const scope = { memberships: [membership('alpha', 'Fire Team Leader'), membership('bravo', null), membership('command', 'Fire Team Leader', null)], roles: [role('alpha'), role('bravo'), role('command')], ownedUnitIds: [] };

test('console admission is exactly the seated team and never the root or an unrelated team', () => {
  assert.deepEqual(teamConsoleUnits(scope).map((m) => m.unit_id), ['alpha']);
});
test('billet or inherited leadership by itself cannot authorize console access', () => {
  assert.deepEqual(teamConsoleUnits({ ...scope, roles: [role('alpha', marine), role('command')] }), []);
  assert.deepEqual(teamConsoleUnits({ ...scope, roles: [], ownedUnitIds: [] }), []);
});
test('removing the billet, membership or live grant removes the team console', () => {
  assert.deepEqual(teamConsoleUnits({ ...scope, memberships: [membership('alpha', null)] }), []);
  assert.deepEqual(teamConsoleUnits({ ...scope, memberships: [] }), []);
  assert.deepEqual(teamConsoleUnits({ ...scope, roles: [role('bravo')] }), []);
});
test('console admission is not a role grant and does not give instance or duty override powers', () => {
  assert.equal(ftl.permissions & (PERMISSIONS.MANAGE_ROLES | PERMISSIONS.ADMINISTRATOR | PERMISSIONS.OVERRIDE_DUTY_POINTS), 0);
  assert.equal(isFireTeamLeaderBillet(' Fire-Team Leader '), true);
  assert.equal(isFireTeamLeaderBillet('Assistant Fire Team Leader'), false);
});
