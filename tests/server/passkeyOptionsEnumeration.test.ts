import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.ts';

// Register: passkey-options-enumerate-usernames. The options for a username must not say whether it exists.

test('passkey sign-in options look the same for a real account without a passkey and for a name that does not exist', async () => {
  const app = await startApp();
  try {
    await app.setupOperator();
    await app.register('marine');
    const ask = async (username: string) => (await app.call('POST', '/api/auth/passkey/options', { body: { username } })).body.options;
    const real = await ask('marine');
    const none = await ask('nobody-by-this-name');
    assert.equal(real.allowCredentials?.length, 1);
    assert.equal(none.allowCredentials?.length, 1);
    assert.deepEqual(Object.keys(real).sort(), Object.keys(none).sort());
    assert.deepEqual(real.allowCredentials[0].transports, none.allowCredentials[0].transports);
    assert.equal(real.allowCredentials[0].id.length, none.allowCredentials[0].id.length);
    assert.deepEqual((await ask('nobody-by-this-name')).allowCredentials, none.allowCredentials, 'the same name gets the same answer every time');
    assert.notDeepEqual(none.allowCredentials, (await ask('someone-else-entirely')).allowCredentials);
  } finally { await app.close(); }
});
