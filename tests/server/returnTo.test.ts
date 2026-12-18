import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forgetPage, pageToReturnTo, rememberPage, RETURN_KEPT_MS, RETURN_KEY } from '../../src/lib/returnTo.ts';

/** A tab's own storage. */
function tab() {
  const kept = new Map<string, string>();
  const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } };
  return { kept, store };
}
const NOON = Date.UTC(2026, 11, 18, 18, 0, 0);

test('a person whose session was ended for them goes back to their page, once', () => {
  const { kept, store } = tab();
  rememberPage('u-rivera', '/work/items/case-41', store, NOON);
  assert.equal(pageToReturnTo('u-rivera', store, NOON + 60_000), '/work/items/case-41');
  // Used once: a later sign-in in the same tab starts on Today.
  assert.equal(kept.size, 0);
  assert.equal(pageToReturnTo('u-rivera', store, NOON + 120_000), null);
});

test('somebody else who signs in on the same tab starts on Today, and the note is gone', () => {
  const { kept, store } = tab();
  rememberPage('u-rivera', '/team/u-okafor', store, NOON);
  assert.equal(pageToReturnTo('u-chen', store, NOON + 60_000), null);
  assert.equal(kept.size, 0);
  assert.equal(pageToReturnTo('u-rivera', store, NOON + 120_000), null);
});

test('only the path is kept: nothing typed into a search box, and nothing that names the person', () => {
  const { kept, store } = tab();
  rememberPage('u-rivera', '/work/queue', store, NOON);
  assert.deepEqual(JSON.parse(kept.get(RETURN_KEY)!), { user: 'u-rivera', to: '/work/queue', at: NOON });
  // An address with a query or a fragment is not a path, and is not kept at all.
  for (const address of ['/work/queue?search=Okafor', '/help/manual#roles']) {
    kept.clear();
    rememberPage('u-rivera', address, store, NOON);
    assert.equal(kept.size, 0, address);
  }
});

test('Today, the sign-in pages and addresses outside the application are never a page to go back to', () => {
  for (const address of ['/', '', '/login', '/login/', '/register', '/reset', '/invite', '/setup', '//evil.example/work', '/\\evil.example', 'https://evil.example/work', 'work/queue']) {
    const { kept, store } = tab();
    rememberPage('u-rivera', address, store, NOON);
    assert.equal(kept.size, 0, `${address} is not kept`);
    // Nor is one that was put there by something else.
    kept.set(RETURN_KEY, JSON.stringify({ user: 'u-rivera', to: address, at: NOON }));
    assert.equal(pageToReturnTo('u-rivera', store, NOON + 1), null, `${address} is not gone back to`);
  }
  // A page whose name only starts like a sign-in page is a page.
  const { store } = tab();
  rememberPage('u-rivera', '/settings', store, NOON);
  assert.equal(pageToReturnTo('u-rivera', store, NOON + 1), '/settings');
});

test('a page left more than a working day ago, or noted in the future, is not gone back to', () => {
  const { store } = tab();
  rememberPage('u-rivera', '/work/queue', store, NOON);
  assert.equal(pageToReturnTo('u-rivera', store, NOON + RETURN_KEPT_MS + 1), null);
  rememberPage('u-rivera', '/work/queue', store, NOON);
  assert.equal(pageToReturnTo('u-rivera', store, NOON + RETURN_KEPT_MS), '/work/queue');
  rememberPage('u-rivera', '/work/queue', store, NOON);
  assert.equal(pageToReturnTo('u-rivera', store, NOON - 1), null);
});

test('a person who chose to sign out is not brought back, and nobody is noted without an account', () => {
  const { kept, store } = tab();
  rememberPage('u-rivera', '/work/queue', store, NOON);
  forgetPage(store);
  assert.equal(pageToReturnTo('u-rivera', store, NOON + 1), null);
  rememberPage(undefined, '/work/queue', store, NOON);
  assert.equal(kept.size, 0);
});

test('a note that cannot be read, or a browser with no storage, leaves the person on Today', () => {
  const { kept, store } = tab();
  for (const raw of ['not json', 'null', '{}', '{"user":"u-rivera","to":"/work/queue"}', '{"user":"u-rivera","to":"/work/queue","at":"noon"}', '{"user":"u-rivera","to":41,"at":1}']) {
    kept.set(RETURN_KEY, raw);
    assert.equal(pageToReturnTo('u-rivera', store, NOON), null, raw);
    assert.equal(kept.size, 0, `${raw} is thrown away`);
  }
  assert.doesNotThrow(() => rememberPage('u-rivera', '/work/queue', null, NOON));
  assert.equal(pageToReturnTo('u-rivera', null, NOON), null);
  assert.doesNotThrow(() => forgetPage(null));
  const refuses = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
  assert.doesNotThrow(() => rememberPage('u-rivera', '/work/queue', refuses, NOON));
  assert.equal(pageToReturnTo('u-rivera', refuses, NOON), null);
  assert.doesNotThrow(() => forgetPage(refuses));
});
