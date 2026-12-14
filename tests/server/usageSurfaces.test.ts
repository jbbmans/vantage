import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SURFACES, surfaceOf } from '../../shared/usageSurfaces.ts';
import { EVENTS, validateProperties } from '../../server/services/telemetry.ts';

/**
 * Where a page is counted on the Usage page (shared/usageSurfaces.ts): one mapping for the views the app reports and the
 * errors it reports, accepted by the server under the same names, with each page the feature audit weighs counted apart
 * (docs/product/FEATURE_AUDIT.md).
 */

test('each page the feature audit weighs is counted apart from its neighbours', () => {
  const counted: Array<[string, string]> = [
    ['/reports/statistics', 'statistics'], ['/reports/library', 'library'], ['/reports', 'studio'], ['/reports/analysis', 'reports'],
    ['/team/dashboard', 'unit_dashboard'], ['/team/invitations', 'team_admin'], ['/team/roles', 'team_admin'], ['/team/units', 'team_admin'],
    ['/team/access-log', 'team_admin'], ['/team/roster', 'team'], ['/team', 'team'], ['/team/workload', 'team'],
    ['/career', 'career_plan'], ['/career/training', 'training'], ['/career/awards', 'awards'], ['/career/counseling', 'counseling'],
    ['/career/readiness', 'readiness'], ['/goals', 'goals'], ['/work/correspondence', 'correspondence'], ['/work/correspondence/abc', 'correspondence'],
    ['/work/tasks', 'tasks'], ['/work/projects/x', 'tasks'], ['/work/queue', 'queue'], ['/work/items/abc', 'queue'],
  ];
  for (const [path, surface] of counted) assert.equal(surfaceOf(path), surface, path);
  assert.equal(surfaceOf('/reference'), 'diagnose');
  assert.equal(surfaceOf('/reference', '?tab=topics'), 'reference');
  assert.equal(surfaceOf('/'), 'dashboard');
  assert.equal(surfaceOf('/console/G8/settings'), 'operator');
  assert.equal(surfaceOf('/somewhere-new'), 'dashboard', 'a page the list does not know is counted with Today, never dropped');
  assert.equal(surfaceOf('/careers'), 'dashboard', 'a prefix is a whole segment');
});

test('every surface the app counts is one the server accepts, for views and for errors alike', () => {
  // surfaceOf can only answer a member of SURFACES (its type says so); the server must take each of them.
  for (const event of ['surface.viewed', 'reliability.client_error'] as const) {
    const spec = EVENTS[event].properties.surface;
    assert.deepEqual(spec.values, SURFACES, `${event} accepts the shared list`);
  }
  for (const surface of SURFACES) assert.deepEqual(validateProperties(EVENTS['surface.viewed'], { surface }), { surface });
  // A tab left open across the release still sends the old name for the career pages, and it is still taken.
  assert.deepEqual(validateProperties(EVENTS['surface.viewed'], { surface: 'career' }), { surface: 'career' });
  assert.deepEqual(validateProperties(EVENTS['surface.viewed'], { surface: 'the-secret-page' }), {}, 'a name outside the list is dropped');
});
