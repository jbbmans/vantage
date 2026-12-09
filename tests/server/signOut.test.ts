import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finishPendingSignOut, signOut, signOutIsPending, SIGN_OUT_PENDING_KEY, type SignOutParts } from '../../src/lib/signOut.ts';

// register: failed-sign-out-keeps-browser-state

function browser(server: { reachable: boolean }) {
  const kept = new Map<string, string>();
  const log: string[] = [];
  let marker = false;
  const parts: SignOutParts = {
    endSession: async () => { if (!server.reachable) throw new Error('offline'); log.push('session ended'); },
    clearBrowser: () => { log.push('browser cleared'); },
    clearQueue: async () => { log.push('queue cleared'); },
    store: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); }, removeItem: (k) => { kept.delete(k); } },
    signedInAgain: () => marker,
  };
  return { parts, log, kept, signInAgain: () => { marker = true; } };
}

test('a sign-out the server answers clears the browser and the queue, and owes nothing', async () => {
  const b = browser({ reachable: true });
  assert.deepEqual(await signOut(b.parts), { ended: true });
  assert.deepEqual(b.log, ['session ended', 'browser cleared', 'queue cleared']);
  assert.equal(signOutIsPending(b.parts.store), false);
  assert.equal(await finishPendingSignOut(b.parts), 'none');
});

test('a sign-out the server never hears still clears the browser, keeps the queue for its owner, and ends the session when the server is back', async () => {
  const server = { reachable: false };
  const b = browser(server);
  assert.deepEqual(await signOut(b.parts), { ended: false });
  assert.deepEqual(b.log, ['browser cleared'], 'drafts, recent visits and the marker go at once; the queue stays');
  assert.equal(signOutIsPending(b.parts.store), true, 'the browser remembers it owes the server a sign-out');
  assert.equal(await finishPendingSignOut(b.parts), 'pending', 'still unreachable: still owed');
  server.reachable = true;
  assert.equal(await finishPendingSignOut(b.parts), 'ended');
  assert.deepEqual(b.log, ['browser cleared', 'session ended', 'browser cleared']);
  assert.equal(b.kept.has(SIGN_OUT_PENDING_KEY), false);
  assert.equal(await finishPendingSignOut(b.parts), 'none');
});

test('a sign-out still owed never ends the session of someone who signed in afterwards', async () => {
  const server = { reachable: false };
  const b = browser(server);
  await signOut(b.parts);
  b.signInAgain();
  server.reachable = true;
  assert.equal(await finishPendingSignOut(b.parts), 'superseded');
  assert.ok(!b.log.includes('session ended'), 'the cookie is the new sign-in’s');
  assert.equal(signOutIsPending(b.parts.store), false);
});
