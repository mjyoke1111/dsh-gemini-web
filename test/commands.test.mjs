import assert from 'node:assert/strict';
import test from 'node:test';
import { registerGeminiWebCommand } from '../src/commands.mjs';

function makeHarness(overrides = {}) {
  let registered = null;
  const addedAccounts = [];
  const bridge = {
    statusSnapshot: () => ({ state: 'running', baseUrl: 'http://127.0.0.1:18083', binaryInstalled: true, binaryPath: '/bin/gw' }),
    probeHealth: async () => ({ reachable: true }),
    listAccounts: async () => ({ ok: true, accounts: [], total: 0, enabled: 0 }),
    addAccount: async (payload) => {
      addedAccounts.push(payload);
      return { ok: true, data: { id: 1 } };
    },
    ...overrides,
  };
  const configStore = {
    publicView: () => ({ mode: 'local', port: 18083 }),
  };
  const ctx = {
    inject(_deps, fn) {
      fn({
        get: () => ({
          register(cmd) {
            registered = cmd;
            return () => {};
          },
        }),
        effect() {},
      });
    },
  };
  registerGeminiWebCommand(ctx, { configStore, bridge });
  return { registered, addedAccounts };
}

test('/gemini-web login imports full multi-KB Cookie-Editor JSON cleanly', async () => {
  const { registered, addedAccounts } = makeHarness();
  assert.ok(registered, 'command should register');
  const bigJson = JSON.stringify([
    { name: '__Secure-1PSID', value: 'psid_val_' + 'a'.repeat(150), domain: '.google.com' },
    { name: '__Secure-1PSIDTS', value: 'ts_val_' + 'b'.repeat(80), domain: '.google.com' },
    { name: 'OSID', value: 'osid_val_' + 'c'.repeat(150), domain: 'gemini.google.com' },
    ...Array.from({ length: 25 }, (_, i) => ({
      name: `EXTRA_${i}`,
      value: 'x'.repeat(250),
      domain: '.google.com',
    })),
  ]);
  assert.ok(bigJson.length > 7000, 'test payload should exceed 2,000 chars');

  const out = await registered.execute(`login ${bigJson}`);
  assert.match(out, /Signed in/i);
  assert.equal(addedAccounts.length, 1);
  assert.match(addedAccounts[0].cookie, /__Secure-1PSID=psid_val_/);
  assert.match(addedAccounts[0].cookie, /OSID=osid_val_/);
});

test('/gemini-web login rejects empty payload with usage help', async () => {
  const { registered, addedAccounts } = makeHarness();
  const out = await registered.execute('login');
  assert.match(out, /Usage:/i);
  assert.equal(addedAccounts.length, 0);
});
