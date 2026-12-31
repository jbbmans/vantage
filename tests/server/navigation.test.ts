import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

// The menu is the information architecture (ADR-0016): every surface reads it, so its invariants are the IA's.
// It is the web app's file, typed by tsconfig.web.json and its '@/' paths; node runs it as it is, so it is loaded by a
// path this project's type check does not follow.
interface Page { to: string; label: string; hint: string; key?: string; keywords?: string }
interface Group { id: string; label: string; key: string; foot?: boolean; pages: Page[] }
interface Nav {
  ALL_PAGES: Page[]; consoleEntry(page: Page, teamOnly: boolean | undefined): Page; FOOTER: Page[]; GROUPS: Group[]; HOME: Page; MOVED: Record<string, string>;
  groupFor(pathname: string): Group | undefined; movedTo(pathname: string, search: string): string | null;
  pageFor(pathname: string): Page | undefined; placeName(to: string): string;
}
const NAV = '../../src/config/nav.ts';
const { ALL_PAGES, consoleEntry, FOOTER, GROUPS, HOME, MOVED, groupFor, movedTo, pageFor, placeName } = await import(NAV) as Nav;

test('the menu is the specification’s top-level structure, with Help and Settings at the foot', () => {
  const top = [HOME.label, ...GROUPS.filter((g) => !g.foot).map((g) => g.label)];
  assert.deepEqual(top, ['Today', 'Work', 'Records', 'Personnel', 'Training & Development', 'Evaluations & Reports', 'Administration']);
  assert.deepEqual(GROUPS.filter((g) => g.foot).map((g) => g.label), ['Help']);
  assert.deepEqual(FOOTER.map((p) => p.label), ['Settings']);
  const pages = (id: string) => GROUPS.find((g) => g.id === id)!.pages.map((p) => p.label);
  assert.deepEqual(pages('records'), ['Overview', 'Timeline', 'Activities', 'Awards', 'Counseling', 'Duty', 'Drafts', 'Contributions']);
  assert.deepEqual(pages('development'), ['Training', 'Career plan', 'Goals', 'Readiness', 'MARADMINs']);
  assert.deepEqual(pages('personnel'), ['Overview', 'Roster', 'Workload']);
  assert.deepEqual(pages('reports'), ['Write a JEPES or FITREP report', 'Analysis', 'Report library', 'Unit dashboard']);
  assert.deepEqual(pages('admin'), ['Invitations', 'Roles', 'Units', 'Access log', 'Unit Manager console', 'Vantage Administrator console', 'Unit Manager console']);
});

test('every G key is used once, and the old ones still open their pages', () => {
  const keys = [...GROUPS.map((g) => g.key), ...ALL_PAGES.filter((p) => p.key).map((p) => p.key!)];
  assert.equal(new Set(keys).size, keys.length, `a key is used twice: ${keys.join(' ')}`);
  for (const k of keys) assert.match(k, /^[a-z]$/);
  const opens = (key: string) => {
    const group = GROUPS.find((g) => g.key === key);
    return group ? group.pages[0].to : ALL_PAGES.find((p) => p.key === key)?.to;
  };
  // Keyboard efficiency: each letter someone already knows lands where it did before the menu changed.
  for (const [key, to] of Object.entries({ d: '/', w: '/work/queue', r: '/record', g: '/goals', p: '/reports', t: '/team', f: '/reference', m: '/maradmins', h: '/help', s: '/settings', o: '/console' })) {
    assert.equal(opens(key), to, `G ${key.toUpperCase()}`);
  }
  assert.equal(opens('c'), '/career/training');
  assert.equal(opens('a'), '/team/invitations');
  assert.equal(opens('k'), undefined, 'K (Knowledge) is retired');
});

test('the console’s entry says what it opens for someone who has only the Team console, and is unchanged for everyone else', () => {
  const entry = pageFor('/console')!;
  const theirs = consoleEntry(entry, true);
  // Search matches the label, the hint and the other words, in lower case.
  assert.match(`${theirs.label} ${theirs.hint} ${theirs.keywords ?? ''}`.toLowerCase(), /team console/);
  assert.doesNotMatch(theirs.hint, /Unit Instance/, 'it promises no authority they do not hold');
  const console = readFileSync(new URL('../../src/console/TeamConsole.tsx', import.meta.url), 'utf8');
  assert.ok(console.includes(`lede: '${theirs.hint}.'`), 'the hint is the line the Team console opens with');
  assert.equal(theirs.label, 'Team console', 'it goes by the name the console gives itself');
  assert.ok(console.includes(`railLabel="${theirs.label}"`));
  assert.match(theirs.keywords ?? '', /unit manager console/, 'and is still found by the name the sign-in screen uses');
  assert.equal(theirs.to, '/console');
  assert.equal(theirs.key, 'o');
  for (const teamOnly of [false, undefined]) assert.equal(consoleEntry(entry, teamOnly), entry);
  for (const page of ALL_PAGES.filter((p) => p !== entry)) assert.equal(consoleEntry(page, true), page, page.to);
});

test('Search finds the Duty page by what a reviewer calls the duty waiting there', () => {
  const duty = pageFor('/record/duty')!;
  const words = `${duty.label} ${duty.hint} ${duty.keywords ?? ''}`.toLowerCase();
  for (const typed of ['review', 'review duty', 'duty review', 'duty to review', 'approve duty', 'return duty', 'waiting', 'decide', 'watch', 'stand duty']) {
    assert.ok(words.includes(typed), typed);
  }
});

test('each page sits in one group, and every page in the menu is a route', () => {
  const seen = new Map<string, string>();
  for (const g of GROUPS) for (const p of g.pages) {
    assert.ok(!seen.has(p.to), `${p.to} is in ${seen.get(p.to)} and ${g.label}`);
    seen.set(p.to, g.label);
  }
  const app = readFileSync(new URL('../../src/App.tsx', import.meta.url), 'utf8');
  const routes = new Set([...app.matchAll(/<Route path="([^"]+)"/g)].map((m) => `/${m[1].replace(/\/\*$/, '')}`));
  const team = [...app.matchAll(/\['([a-z-]+)', '[a-z]+'\]/g)].map((m) => `/team/${m[1]}`);
  for (const p of ALL_PAGES) {
    if (p.to === '/') continue;
    assert.ok(routes.has(p.to) || team.includes(p.to), `${p.to} has no route in src/App.tsx`);
  }
});

test('a page keeps its address when it changes group, and its group is read from the page', () => {
  const group = (path: string) => groupFor(path)?.label;
  assert.equal(group('/career/awards'), 'Records');
  assert.equal(group('/career/counseling'), 'Records');
  assert.equal(group('/career/training'), 'Training & Development');
  assert.equal(group('/career'), 'Training & Development');
  assert.equal(group('/goals'), 'Training & Development');
  assert.equal(group('/maradmins'), 'Training & Development');
  assert.equal(group('/reference'), 'Work');
  assert.equal(group('/team'), 'Personnel');
  assert.equal(group('/team/roster'), 'Personnel');
  assert.equal(group('/team/dashboard'), 'Evaluations & Reports');
  assert.equal(group('/team/roles'), 'Administration');
  assert.equal(group('/team/access-log'), 'Administration');
  assert.equal(group('/console'), 'Administration');
  assert.equal(group('/help'), 'Help');
  assert.equal(group('/work/items/abc'), 'Work');
  assert.equal(group('/records/abc'), 'Records');
  assert.equal(group('/team/4b1e'), 'Personnel');
  // A goal, task or project opened from a notification (/records/<table>/<id>) is with its list, not with Records.
  assert.equal(group('/records/goals/abc'), 'Training & Development');
  assert.equal(group('/records/tasks/abc'), 'Work');
  assert.equal(group('/records/projects/abc'), 'Work');
  assert.equal(group('/'), undefined);
  assert.equal(group('/settings'), undefined);
  // The longest match wins: Awards, not Career plan.
  assert.equal(pageFor('/career/awards')?.label, 'Awards');
  assert.equal(pageFor('/career')?.label, 'Career plan');
  // A trailing slash is the same page, as the router treats it.
  assert.equal(group('/record/'), 'Records');
  assert.equal(pageFor('/record/')?.label, 'Overview');
  assert.equal(group('/career/'), 'Training & Development');
  assert.equal(group('/reports/'), 'Evaluations & Reports');
  assert.equal(group('/team/roles/'), 'Administration');
  assert.equal(pageFor('/')?.label, 'Today');
});

test('placeName names a place the way the menu does', () => {
  assert.equal(placeName('/career/awards'), 'Records → Awards');
  assert.equal(placeName('/career/training'), 'Training & Development → Training');
  assert.equal(placeName('/record/activities?import=1'), 'Records → Activities');
  assert.equal(placeName('/team/dashboard'), 'Evaluations & Reports → Unit dashboard');
  assert.equal(placeName('/'), 'Today');
  assert.equal(placeName('/settings'), 'Settings');
  assert.equal(placeName('/nowhere'), '/nowhere');
});

/** A document as one line of text, so a sentence that wraps still reads as a sentence. */
const prose = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').replace(/\s+/g, ' ');

test('the information architecture’s table lists every page of every group, as the menu does', () => {
  const doc = readFileSync(new URL('../../docs/product/INFORMATION_ARCHITECTURE.md', import.meta.url), 'utf8').split('\n');
  for (const g of GROUPS) {
    const row = doc.find((l) => l.startsWith(`| **${g.label}** (`) || l.startsWith(`| ${g.label} (`));
    assert.ok(row, `no row for ${g.label}`);
    const pages = row.split(' | ')[2];
    for (const p of g.pages) assert.ok(pages.includes(p.label), `${g.label} leaves out ${p.label}`);
  }
});

test('the architecture guide’s sentence about the menu names every group in order, and Help', () => {
  // Only that sentence: "Work" and "Records" are ordinary words everywhere else in the guide.
  const sentence = /The menu is defined once in `src\/config\/nav\.ts`.*?with (\w+) at the foot\./.exec(prose('docs/engineering/ARCHITECTURE.md'));
  assert.ok(sentence, 'the sentence is there');
  assert.ok(sentence[0].includes(`(${GROUPS.filter((g) => !g.foot).map((g) => g.label).join(', ')})`), sentence[0]);
  assert.equal(sentence[1], GROUPS.find((g) => g.foot)!.label);
});

test('a place the README and the product documents send a reader to is in the menu under that group', () => {
  for (const path of ['README.md', 'docs/product/USERS.md', 'docs/product/OPERATING_MODEL.md']) {
    const places = [...prose(path).matchAll(/((?:[A-Z][a-z]+(?: & )?)+) → ([A-Z][a-z]+)/g)];
    assert.ok(places.length, path);
    for (const [place, group, page] of places) {
      // Settings is one page, so what follows its arrow is a section of it and not a page of the menu.
      if (FOOTER.some((p) => p.label === group)) continue;
      assert.ok(GROUPS.find((g) => g.label === group)?.pages.some((p) => p.label.startsWith(page)), `${path}: ${place}`);
    }
  }
});

test('no guide sends a reader to Team, a group the menu no longer has', () => {
  // The guides directly under docs/, and the README. The decision records below them keep the words of their day.
  const guides = ['README.md', ...readdirSync(new URL('../../docs/', import.meta.url)).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)];
  assert.ok(guides.length > 5, guides.join(', '));
  assert.ok(!GROUPS.some((g) => g.label === 'Team'));
  for (const path of guides) assert.doesNotMatch(prose(path), /\bTeam\*{0,2}(?: →| in the app\b)/, path);
});

test('every old address still lands on a page in the menu, with its query kept', () => {
  const lands = (path: string, search = '') => {
    const to = movedTo(path, search);
    assert.ok(to, `${path}${search} is not redirected`);
    const page = pageFor(to.split('?')[0]);
    assert.ok(page, `${path}${search} lands on ${to}, which is no page`);
    return to;
  };
  for (const from of Object.keys(MOVED)) lands(from);
  const tabs: Record<string, string[]> = {
    '/work': ['queue', 'tasks', 'projects', 'mail'],
    '/record': ['overview', 'entries', 'drafts', 'contributions'],
    '/career': ['plan', 'training', 'awards', 'counseling', 'readiness', 'messages'],
    '/reports': ['packages', 'analysis', 'statistics'],
    '/team': ['overview', 'workload', 'roster', 'dashboard', 'invites', 'roles', 'units', 'audit'],
  };
  for (const [path, list] of Object.entries(tabs)) for (const tab of list) lands(path, `?tab=${tab}`);
  assert.equal(lands('/career', '?tab=awards&open=7'), '/career/awards?open=7');
  // Statistics is Analysis's By month view (ADR-0081): the view comes first, the old address's own query after it.
  assert.equal(lands('/reports/statistics'), '/reports/analysis?view=month');
  assert.equal(lands('/reports/statistics', '?period=custom&from=2026-01-01&to=2026-03-31'), '/reports/analysis?view=month&period=custom&from=2026-01-01&to=2026-03-31');
  assert.equal(lands('/reports', '?tab=statistics&period=last90'), '/reports/analysis?view=month&period=last90');
  assert.equal(lands('/reports/statistics', '?view=bullets&tag=a&tag=b'), '/reports/analysis?view=month&tag=a&tag=b', 'the view is the destination’s; a repeated key keeps every value');
  assert.equal(movedTo('/career/awards', ''), null, 'a current address is not redirected');
});
